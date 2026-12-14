// SPDX-License-Identifier: AGPL-3.0-or-later
// Собственный разбор RTF (ADR-036, шаг 3): токенизатор с группами, таблицы шрифтов и цветов, оформление текста и абзацев,
// списки (\ls, \ilvl, \listtable), таблицы (\trowd, \cellx, объединение), картинки png и jpeg, поля (ссылки, номер страницы),
// сноски, колонтитулы, поля страницы, разрывы страниц. Кодировки: \uN и \'hh по кодовой странице шрифта (\fcharset) или \ansicpg.
// Что не перенесено, возвращается списком (`lossy`). Ничего не теряется молча.

import type { Mark, Node as PMNode } from 'prosemirror-model';
import { schema } from '../schema';
import { newMeta, type DocMeta, type HfDoc, type PageSetup } from '../docx';

type Dest = 'main' | 'bkm' | 'sv' | 'ovrentry' | 'skip' | 'fonttbl' | 'colortbl' | 'stylesheet' | 'listtable' | 'listoverride' | 'pict' | 'header' | 'footer' | 'footnote' | 'fldinst' | 'fldrslt' | 'fontentry' | 'liststyle';

interface CharState { f: number; fs: number; b: boolean; i: boolean; ul: boolean; strike: boolean; fx: string[]; pos: 'sup' | 'sub' | ''; cf: number; hl: number; hidden: boolean }
interface Gs extends CharState { dest: Dest; uc: number }

interface ParaState { qa: string; li: number; fi: number; sb: number; sa: number; sl: number; slmult: number; ls: number; ilvl: number; s: number; pagebb: boolean; outline: number; intbl: boolean; pnBullet: boolean; pnNum: boolean }
const freshPara = (): ParaState => ({ qa: '', li: 0, fi: 0, sb: 0, sa: 0, sl: 0, slmult: 0, ls: 0, ilvl: 0, s: 0, pagebb: false, outline: -1, intbl: false, pnBullet: false, pnNum: false });

interface Item { node: PMNode; list?: { id: number; level: number; ordered: boolean; fmt: string; start: number } }
interface Cell { x: number; items: PMNode[]; hmerge: 'first' | 'cont' | ''; vmerge: 'first' | 'cont' | ''; bg: string | null }
interface Row { cells: Cell[]; header: boolean }

const CHARSET_CP: Record<number, number> = { 0: 1252, 204: 1251, 238: 1250, 161: 1253, 162: 1254, 177: 1255, 178: 1256, 186: 1257, 163: 1258, 222: 874, 128: 932, 134: 936, 129: 949, 136: 950, 255: 866, 254: 437 };
const decoders = new Map<number, TextDecoder | null>();
function decodeBytes(bytes: number[], cp: number): string {
  let d = decoders.get(cp);
  if (d === undefined) {
    const label = cp === 866 ? 'ibm866' : cp === 932 ? 'shift_jis' : cp === 936 ? 'gbk' : cp === 949 ? 'euc-kr' : cp === 950 ? 'big5' : cp === 437 ? 'ibm866' : `windows-${cp}`;
    try { d = new TextDecoder(label); } catch { d = null; }
    decoders.set(cp, d);
  }
  return d ? d.decode(Uint8Array.from(bytes)) : String.fromCharCode(...bytes);
}

const NFC: Record<number, { ordered: boolean; fmt: string }> = { 0: { ordered: true, fmt: 'decimal' }, 1: { ordered: true, fmt: 'upperRoman' }, 2: { ordered: true, fmt: 'lowerRoman' }, 3: { ordered: true, fmt: 'upperLetter' }, 4: { ordered: true, fmt: 'lowerLetter' }, 23: { ordered: false, fmt: 'bullet' }, 255: { ordered: false, fmt: 'bullet' } };

export interface RtfResult { doc: PMNode; meta: DocMeta; lossy: string[] }

class Sink {
  blocks: Item[] = [];
  inline: PMNode[] = [];
  rows: Row[] = [];
  curRow: Row | null = null;
  cellItems: PMNode[] = [];
  pendingBreak = false;
}

export function importRtf(bytes: Uint8Array): RtfResult {
  let src = '';
  // «Грязные» файлы бывают с символами прямо в UTF-8 (не \'hh и \uN): тогда читаем их как UTF-8.
  let utf8Raw = false;
  try {
    const u = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (/[^\u0000-\u007f]/.test(u)) { src = u; utf8Raw = true; }
  } catch { /* обычный RTF: только ASCII и \'hh, либо 8-битная кодировка */ }
  if (!utf8Raw) for (let i = 0; i < bytes.length; i += 8192) src += String.fromCharCode(...bytes.subarray(i, i + 8192));
  if (!/^\s*\{\\rtf/.test(src.slice(0, 64))) throw new Error('нет заголовка {\\rtf');

  const loss = new Map<string, number>();
  const lose = (w: string) => loss.set(w, (loss.get(w) ?? 0) + 1);
  const meta = newMeta();
  const fonts = new Map<number, { name: string; cp: number }>();
  const colors: string[] = []; // индекс 0 — авто (первая «;» таблицы)
  const styleNames = new Map<number, string>();
  const listLevels = new Map<number, { ordered: boolean; fmt: string; start: number }[]>(); // listid → уровни
  const overrides = new Map<number, number>(); // ls → listid
  let ansicp = 1252, deff = 0, uc0 = 1;
  let baseSize = 12, baseFont = '', baseColorIdx = 0, baseKnown = false;
  let sects = 0;
  let paperW = 0, paperH = 0, marg = { l: 0, r: 0, t: 0, b: 0 }, landscape = false, cols = 0, colsx = 0;
  // Параметры текущего раздела (\sectd … \sect) поверх параметров документа; готовые разделы копятся в secs.
  type Sec = { w?: number; h?: number; l?: number; r?: number; t?: number; b?: number; land?: boolean; cols?: number; colsx?: number };
  let afterSect = false;
  let bkmName = '';
  // Плавающая фигура с картинкой (\shp): положение и обтекание передаются картинке.
  type Shp = { l: number; t: number; r: number; b: number; bx: string; by: string; wr: number; behind: boolean };
  let shp = null as Shp | null;
  let sec: Sec = {};
  const secs: Sec[] = [];
  // Плавающая таблица (\tposx, \tposy, \tpvpg …): рамка вокруг таблицы.
  type TPos = { x: number; y: number; hr: string; vr: string; dist: number[] };
  let tposCur = null as TPos | null;

  const main = new Sink(), header = new Sink(), footer = new Sink();
  let sink = main;
  const sinkStack: { sink: Sink; foot?: boolean }[] = [];
  let footBlocks: PMNode[] | null = null;
  let para = freshPara();
  let row: { xs: number[]; cells: { hmerge: 'first' | 'cont' | ''; vmerge: 'first' | 'cont' | ''; bg: string | null }[]; header: boolean } = { xs: [], cells: [], header: false };
  let cellDef: { hmerge: 'first' | 'cont' | ''; vmerge: 'first' | 'cont' | ''; bg: string | null } = { hmerge: '', vmerge: '', bg: null };
  let pic = null as { type: string; hex: string; w: number; h: number; gw: number; gh: number } | null;
  let fieldKind = null as { href: string | null; page: '' | 'page' | 'pages' } | null;
  let fldinst = '';
  let listDef = null as { id: number; levels: { ordered: boolean; fmt: string; start: number }[] } | null;
  let ovr = null as { listid: number; ls: number } | null;
  let fontDef = null as { num: number; name: string; cp: number } | null;
  let colorDef = { r: 0, g: 0, b: 0, has: false };
  let styleNum = -1;
  let styleF = -1, styleFs = 0, styleCf = 0;
  let styleName = '';
  let hexBytes: number[] = [];
  let hexCp = 1252;

  let g: Gs = { dest: 'main', uc: 1, f: 0, fs: 24, b: false, i: false, ul: false, strike: false, fx: [], pos: '', cf: 0, hl: 0, hidden: false };
  const stack: Gs[] = [];
  const plain = (): void => { g.f = deff; g.fs = baseKnown ? Math.round(baseSize * 2) : 24; g.b = false; g.i = false; g.ul = false; g.strike = false; g.fx = []; g.pos = ''; g.cf = 0; g.hl = 0; g.hidden = false; };

  const hex = (c: string) => '0123456789abcdef'.includes(c.toLowerCase());
  const marksNow = (heading: boolean): Mark[] => {
    const m: Mark[] = [];
    if (g.b && !heading) m.push(schema.marks.strong.create());
    if (g.i) m.push(schema.marks.em.create());
    if (g.ul) m.push(schema.marks.underline.create());
    if (g.strike) m.push(schema.marks.strike.create());
    if (g.pos === 'sup') m.push(schema.marks.sup.create());
    if (g.pos === 'sub') m.push(schema.marks.sub.create());
    const font = fonts.get(g.f)?.name ?? '';
    const size = g.fs / 2;
    const col = g.cf ? colors[g.cf] : '';
    const bg = g.hl ? colors[g.hl] : '';
    const attrs = {
      font: font && font !== baseFont ? font : null,
      size: Math.abs(size - baseSize) > 0.01 ? size : null,
      color: col && col !== '#000000' && g.cf !== baseColorIdx ? col : null,
      bg: bg || null,
      fx: g.fx.length ? g.fx.join(' ') : null,
    };
    if (attrs.font || attrs.size || attrs.color || attrs.bg || attrs.fx) m.push(schema.marks.textStyle.create(attrs));
    return m;
  };
  let linkHref: string | null = null;
  let headingNow = false;
  const flushHex = (): void => {
    if (!hexBytes.length) return;
    const t = decodeBytes(hexBytes, hexCp);
    hexBytes = [];
    addText(t);
  };
  const addText = (t0: string): void => {
    // Нулевые знаки (в конце файлов Р7 бывает «\0») в текст не идут.
    const t = t0.replace(/\u0000/g, '');
    if (!t || g.hidden) return;
    if (g.dest === 'fldinst') { fldinst += t; return; }
    if (g.dest === 'bkm') { bkmName += t; return; }
    if (g.dest !== 'main' && g.dest !== 'fldrslt' && g.dest !== 'header' && g.dest !== 'footer' && g.dest !== 'footnote') return;
    let marks = marksNow(headingNow);
    if (fieldKind?.href && g.dest === 'fldrslt') marks = [...schema.marks.link.create({ href: fieldKind.href }).addToSet(marks)];
    if (fieldKind?.page && g.dest === 'fldrslt') return; // текст результата поля страницы заменяется полем
    sink.inline.push(schema.text(t, marks));
  };

  const flushPara = (isRowCell = false): void => {
    flushHex();
    const inl = sink.inline;
    sink.inline = [];
    const name = styleNames.get(para.s) ?? '';
    const hm = /^(?:heading|заголовок)\s*(\d)/i.exec(name);
    const level = hm ? Number(hm[1]) : para.outline >= 0 && para.outline < 6 ? para.outline + 1 : 0;
    const align = para.qa === 'qc' ? 'center' : para.qa === 'qr' ? 'right' : para.qa === 'qj' ? 'justify' : null;
    const attrs: Record<string, unknown> = {
      align,
      indent: para.li > 0 ? Math.round((para.li / 20) * 10) / 10 : null,
      first: para.fi ? Math.round((para.fi / 20) * 10) / 10 : null,
      before: para.sb ? Math.round((para.sb / 20) * 10) / 10 : null,
      after: para.sa ? Math.round((para.sa / 20) * 10) / 10 : null,
      line: para.sl > 0 && para.slmult === 1 ? Math.round((para.sl / 240) * 100) / 100 : null,
      pageBreakBefore: para.pagebb || sink.pendingBreak,
    };
    if (attrs.line === 1) attrs.line = null;
    sink.pendingBreak = false;
    const node = level ? schema.nodes.heading.create({ ...attrs, level }, inl) : schema.nodes.paragraph.create(attrs, inl);
    if (para.intbl || isRowCell) { sink.cellItems.push(node); return; }
    if (afterSect && sink === main) { afterSect = false; if (!level && !para.ls && inl.length === 0) return; }
    if (sink.rows.length && !rowOpen) placeTable();
    const item: Item = { node };
    if (para.ls) {
      const levels = listLevels.get(overrides.get(para.ls) ?? para.ls) ?? [];
      const lv = levels[para.ilvl] ?? levels[0];
      const info = lv ?? { ordered: false, fmt: 'bullet', start: 1 };
      item.list = { id: para.ls, level: para.ilvl, ordered: info.ordered, fmt: info.fmt, start: info.start };
    } else if (para.pnBullet || para.pnNum) {
      item.list = { id: -1, level: 0, ordered: para.pnNum, fmt: 'decimal', start: 1 };
    }
    sink.blocks.push(item);
  };

  // Таблицы: строки копятся в sink.rows, готовая таблица собирается, когда начинается абзац вне таблицы.
  const rowCells: { content: PMNode[]; x: number; def: typeof cellDef }[] = [];
  let rowOpen = false;
  const endCell = (): void => {
    flushHex();
    // Последний абзац ячейки закрывает сама ячейка: «текст\\par\\cell» — это абзац и ещё один пустой (так читает Word).
    { const keep = para; para = { ...para, intbl: true }; flushPara(true); para = keep; }
    const xIdx = rowCells.length;
    rowCells.push({ content: sink.cellItems, x: row.xs[xIdx] ?? 0, def: row.cells[xIdx] ?? { hmerge: '', vmerge: '', bg: null } });
    sink.cellItems = [];
  };
  const endRow = (): void => {
    const rowOut: Row = { cells: rowCells.map((c) => ({ x: c.x, items: c.content, hmerge: c.def.hmerge, vmerge: c.def.vmerge, bg: c.def.bg })), header: row.header };
    sink.rows.push(rowOut);
    rowCells.length = 0;
    row = { xs: [], cells: [], header: false };
    cellDef = { hmerge: '', vmerge: '', bg: null };
    rowOpen = false;
  };
  const buildTable = (rows: Row[]): PMNode | null => {
    if (!rows.length) return null;
    const xs = [...new Set(rows.flatMap((r) => r.cells.map((c) => c.x)))].filter((x) => x > 0).sort((a, b) => a - b);
    const colOf = (x: number) => Math.max(0, xs.indexOf(x));
    const placed: { cell: Cell; r: number; col: number; span: number; rowspan: number }[][] = rows.map(() => []);
    rows.forEach((r, ri) => {
      let start = 0;
      r.cells.forEach((c) => {
        const end = colOf(c.x);
        const span = Math.max(1, end - start + 1);
        placed[ri].push({ cell: c, r: ri, col: start, span, rowspan: 1 });
        start = end + 1;
      });
    });
    // Горизонтальное объединение: продолжения вливаются в первую ячейку.
    for (const row2 of placed) {
      for (let k = 0; k < row2.length; k++) {
        if (row2[k].cell.hmerge === 'cont' && k > 0) { row2[k - 1].span += row2[k].span; row2.splice(k, 1); k--; }
      }
    }
    // Вертикальное: продолжение с тем же началом колонки удлиняет ячейку выше.
    for (let ri = 1; ri < placed.length; ri++) {
      for (let k = 0; k < placed[ri].length; k++) {
        const pc = placed[ri][k];
        if (pc.cell.vmerge !== 'cont') continue;
        for (let up = ri - 1; up >= 0; up--) {
          const o = placed[up].find((x) => x.col === pc.col);
          if (o && o.cell.vmerge !== 'cont') { o.rowspan += 1; break; }
          if (o && o.cell.vmerge === 'cont') continue;
        }
        placed[ri].splice(k, 1);
        k--;
      }
    }
    const trs = placed.map((rowCells2, ri) => schema.nodes.table_row.create({ header: rows[ri].header }, rowCells2.map((pc) => {
      const widths = xs.length ? xs.slice(pc.col, pc.col + pc.span).map((x, i) => Math.round(((x - (i === 0 ? (pc.col > 0 ? xs[pc.col - 1] : 0) : xs[pc.col + i - 1])) / 20) * (4 / 3))) : null;
      return schema.nodes.table_cell.create({ colspan: pc.span, rowspan: pc.rowspan, colwidth: widths && widths.length === pc.span && widths.every((w) => w > 0) ? widths : null, background: pc.cell.bg }, pc.cell.items.length ? pc.cell.items : [schema.nodes.paragraph.create()]);
    })));
    return schema.nodes.table.create({ borders: true }, trs.filter((r) => r.childCount));
  };

  // Сборка блоков приёмника: абзацы, списки, таблицы в порядке следования.
  const outBlocks = (s: Sink): PMNode[] => {
    const out: PMNode[] = [];
    interface L { id: number; ordered: boolean; fmt: string; start: number; items: { kids: PMNode[]; sub: L | null }[] }
    const finish = (l: L): PMNode => {
      const items = l.items.map((it) => {
        const kids = it.kids.length && it.kids[0].type === schema.nodes.paragraph ? it.kids : [schema.nodes.paragraph.create(), ...it.kids];
        if (it.sub) kids.push(finish(it.sub));
        return schema.nodes.list_item.create(null, kids);
      });
      return l.ordered ? schema.nodes.ordered_list.create({ order: l.start, fmt: l.fmt }, items) : schema.nodes.bullet_list.create(null, items);
    };
    let top: L | null = null;
    for (const it of s.blocks) {
      if (!it.list) { if (top) { out.push(finish(top)); top = null; } out.push(it.node); continue; }
      const lv = it.list;
      if (top && top.id !== lv.id) { out.push(finish(top)); top = null; }
      if (!top) top = { id: lv.id, ordered: lv.ordered, fmt: lv.fmt, start: lv.start, items: [] };
      let cur: L = top;
      for (let d = 0; d < lv.level; d++) {
        const last = cur.items[cur.items.length - 1] ?? (cur.items.push({ kids: [], sub: null }), cur.items[0]);
        if (!last.sub) last.sub = { id: lv.id, ordered: lv.ordered, fmt: lv.fmt, start: lv.start, items: [] };
        cur = last.sub;
      }
      cur.items.push({ kids: [it.node], sub: null });
    }
    if (top) out.push(finish(top));
    return out;
  };
  const placeTable = (): void => {
    if (!sink.rows.length) return;
    const t = buildTable(sink.rows);
    sink.rows = [];
    if (!t) return;
    if (tposCur && sink === main) {
      const tp = tposCur;
      const pg = tp.vr === 'pg' || tp.hr === 'pg' || (!tp.hr && !tp.vr);
      const float = { mode: 'front' as const, hRel: (tp.hr === 'mrg' ? 'margin' : tp.hr === 'col' ? 'column' : 'page') as 'page' | 'margin' | 'column', hOff: tp.x / 15, hAlign: null, vRel: (tp.vr === 'mrg' ? 'margin' : tp.vr === 'para' ? 'paragraph' : pg || tp.vr === 'pg' ? 'page' : 'paragraph') as 'page' | 'margin' | 'paragraph', vOff: tp.y / 15, vAlign: null, dist: tp.dist.map((d) => d / 15) as [number, number, number, number] };
      sink.blocks.push({ node: schema.nodes.frame.create({ float, width: null, height: null, border: null, fill: null, pad: [0, 0, 0, 0], kind: 'table' }, [t]) });
      tposCur = null;
      return;
    }
    sink.blocks.push({ node: t });
  };

  const hdrStart = (which: 'header' | 'footer'): void => { sinkStack.push({ sink }); sink = which === 'header' ? header : footer; };

  let i = 0;
  const n = src.length;
  const num = (s: string | undefined): number | undefined => (s === undefined ? undefined : parseInt(s, 10));

  const control = (w: string, p: number | undefined): void => {
    // Таблицы справочников.
    if (g.dest === 'fonttbl' || g.dest === 'fontentry') {
      if (w === 'f' && p !== undefined) { fontDef = { num: p, name: '', cp: ansicp }; g.dest = 'fontentry'; }
      else if (w === 'fcharset' && fontDef && p !== undefined) fontDef.cp = CHARSET_CP[p] ?? ansicp;
      else if (w === 'falt' || w === 'panose' || w === 'fname') g.dest = 'skip';
      return;
    }
    if (g.dest === 'colortbl') {
      if (w === 'red') { colorDef.r = p ?? 0; colorDef.has = true; } else if (w === 'green') { colorDef.g = p ?? 0; colorDef.has = true; } else if (w === 'blue') { colorDef.b = p ?? 0; colorDef.has = true; }
      return;
    }
    if (g.dest === 'stylesheet') {
      if (w === 's' && p !== undefined) { styleNum = p; styleName = ''; }
      else if (w === 'cs' || w === 'ds' || w === 'ts') styleNum = -2;
      else if (styleNum === 0 && w === 'f' && p !== undefined) styleF = p;
      else if (styleNum === 0 && w === 'fs' && p) styleFs = p;
      else if (styleNum === 0 && w === 'cf' && p !== undefined) styleCf = p;
      return;
    }
    if (g.dest === 'listtable' || g.dest === 'liststyle') {
      if (w === 'list') { listDef = { id: 0, levels: [] }; g.dest = 'liststyle'; }
      else if (w === 'listlevel' && listDef) listDef.levels.push({ ordered: false, fmt: 'bullet', start: 1 });
      else if (w === 'levelnfc' && listDef && listDef.levels.length && p !== undefined) { const f = NFC[p] ?? { ordered: false, fmt: 'bullet' }; Object.assign(listDef.levels[listDef.levels.length - 1], f); }
      else if (w === 'levelstartat' && listDef && listDef.levels.length && p !== undefined) listDef.levels[listDef.levels.length - 1].start = p;
      else if (w === 'listid' && listDef && p !== undefined) listDef.id = p;
      else if (w === 'leveltext' || w === 'levelnumbers' || w === 'listname' || w === 'liststylename') g.dest = 'skip';
      return;
    }
    if (g.dest === 'listoverride' || g.dest === 'ovrentry') {
      if (w === 'listoverride') { ovr = { listid: 0, ls: 0 }; g.dest = 'ovrentry'; }
      else if (w === 'listid' && ovr && p !== undefined) ovr.listid = p;
      else if (w === 'ls' && ovr && p !== undefined) ovr.ls = p;
      return;
    }
    if (g.dest === 'pict') {
      if (w === 'pngblip' || w === 'jpegblip' || w === 'wmetafile' || w === 'emfblip' || w === 'dibitmap' || w === 'wbitmap' || w === 'macpict') { pic ??= { type: '', hex: '', w: 0, h: 0, gw: 0, gh: 0 }; pic.type = w; }
      else if (pic && p !== undefined) { if (w === 'picw') pic.w = p; else if (w === 'pich') pic.h = p; else if (w === 'picwgoal') pic.gw = p; else if (w === 'pichgoal') pic.gh = p; }
      return;
    }
    if (g.dest === 'skip' || g.dest === 'fldinst') return;

    switch (w) {
      // справочные: версия кода страницы, шрифт по умолчанию
      case 'ansicpg': if (p) ansicp = p; return;
      case 'deff': deff = p ?? 0; g.f = deff; return;
      case 'uc': g.uc = p ?? 1; return;
      // назначения
      case 'fonttbl': g.dest = 'fonttbl'; return;
      case 'colortbl': g.dest = 'colortbl'; colorDef = { r: 0, g: 0, b: 0, has: false }; return;
      case 'stylesheet': g.dest = 'stylesheet'; return;
      case 'listtable': g.dest = 'listtable'; return;
      case 'listoverridetable': g.dest = 'listoverride'; return;
      case 'info': case 'private': case 'rsidtbl': case 'generator': case 'themedata': case 'colorschememapping': case 'latentstyles': case 'datastore': case 'xmlnstbl': case 'mmathPr': case 'nonshppict': case 'pgdsctbl': case 'revtbl': case 'listtext': case 'pntext': case 'pntxta': case 'pntxtb': case 'bkmkend': case 'xe': case 'tc': case 'fldtype': case 'ftnsep': case 'ftnsepc': case 'aftnsep': case 'aftnsepc': case 'ftncn': case 'aftncn': case 'userprops': case 'wgrffmtfilter': case 'protusertbl': case 'template': case 'defchp': case 'defpap': case 'pnseclvl': g.dest = 'skip'; return;
      case 'bkmkstart': g.dest = 'bkm'; bkmName = ''; return;
      case 'pict': g.dest = 'pict'; pic = { type: '', hex: '', w: 0, h: 0, gw: 0, gh: 0 }; return;
      case 'header': case 'headerl': case 'headerr': case 'headerf': if (w === 'header') { g.dest = 'header'; hdrStart('header'); } else { g.dest = 'skip'; lose('колонтитулы чётных и первой страницы'); } return;
      case 'footer': case 'footerl': case 'footerr': case 'footerf': if (w === 'footer') { g.dest = 'footer'; hdrStart('footer'); } else { g.dest = 'skip'; lose('колонтитулы чётных и первой страницы'); } return;
      case 'footnote': {
        // Сноска: содержимое собирается в отдельный приёмник, готовая сноска встаёт в основной текст.
        g.dest = 'footnote';
        flushHex();
        sinkStack.push({ sink, foot: true });
        sink = new Sink();
        footBlocks = null;
        return;
      }
      case 'field': g.dest = 'main'; fieldKind = { href: null, page: '' }; fldinst = ''; return;
      case 'fldinst': g.dest = 'fldinst'; return;
      case 'fldrslt': g.dest = 'fldrslt'; return;
      case 'shp': shp = { l: 0, t: 0, r: 0, b: 0, bx: 'margin', by: 'page', wr: 3, behind: false }; return;
      case 'shpleft': if (shp) shp.l = p ?? 0; return;
      case 'shptop': if (shp) shp.t = p ?? 0; return;
      case 'shpright': if (shp) shp.r = p ?? 0; return;
      case 'shpbottom': if (shp) shp.b = p ?? 0; return;
      case 'shpbxpage': case 'shpbxmargin': case 'shpbxcolumn': if (shp) shp.bx = w.slice(5); return;
      case 'shpbypage': case 'shpbymargin': case 'shpbypara': if (shp) shp.by = w.slice(5); return;
      case 'shpwr': if (shp) shp.wr = p ?? 3; return;
      case 'shpfblwtxt': if (shp) shp.behind = !!p; return;
      case 'shprslt': g.dest = 'skip'; shp = null; return;
      case 'shpinst': return;
      case 'sn': g.dest = 'skip'; return;
      case 'sv': g.dest = 'sv'; return;
      case 'shptxt': lose('надписи (текст надписи стал обычными абзацами)'); return;
      case 'do': g.dest = 'skip'; lose('фигуры и рисованные объекты'); return;
      case 'object': g.dest = 'skip'; lose('внедрённые объекты'); return;
      case 'atrfstart': case 'annotation': case 'atnid': case 'atnauthor': g.dest = 'skip'; lose('примечания (комментарии)'); return;
      case 'revised': case 'deleted': lose('отметки исправлений (текст взят как есть)'); return;
      // абзац
      case 'pard': para = { ...freshPara(), intbl: false }; return;
      case 'plain': plain(); return;
      case 'par': {
        flushPara();
        placeTableIfNeeded();
        para.pnBullet = false; para.pnNum = false;
        return;
      }
      case 'sect': case 'page':
        if (w === 'sect' && !para.intbl) {
          flushIfAny();
          if (sink === main) {
            // Конец раздела: разрыв-узел (страница следующего раздела подставится в конце); пустой абзац сразу после него — носитель разрыва (Word держит его в конце прошлого раздела), отдельным не нужен.
            if (sink.rows.length && !rowOpen) placeTable();
            secs.push(sec); sec = {};
            sink.blocks.push({ node: schema.nodes.section_break.create({ page: null }) });
            afterSect = true;
          } else sink.pendingBreak = true;
        } else if (w === 'page') { flushIfAny(); sink.pendingBreak = true; }
        return;
      case 'line': flushHex(); sink.inline.push(schema.nodes.hard_break.create()); return;
      case 'tab': addText('\t'); return;
      case 'cell': endCell(); return;
      case 'row': endRow(); return;
      case 'intbl': para.intbl = true; return;
      case 'trowd': if (!sink.rows.length) tposCur = null; row = { xs: [], cells: [], header: false }; cellDef = { hmerge: '', vmerge: '', bg: null }; rowOpen = true; para.intbl = true; return;
      case 'trhdr': row.header = true; return;
      case 'clmgf': cellDef.hmerge = 'first'; return;
      case 'clmrg': cellDef.hmerge = 'cont'; return;
      case 'clvmgf': cellDef.vmerge = 'first'; return;
      case 'clvmrg': cellDef.vmerge = 'cont'; return;
      case 'clcbpat': if (p !== undefined && colors[p]) cellDef.bg = colors[p]; return;
      case 'cellx': row.xs.push(p ?? 0); row.cells.push(cellDef); cellDef = { hmerge: '', vmerge: '', bg: null }; return;
      case 'qc': case 'qr': case 'ql': case 'qj': para.qa = w === 'ql' ? '' : w; return;
      case 'li': para.li = p ?? 0; return;
      case 'lin': if (para.li === 0) para.li = p ?? 0; return;
      case 'fi': para.fi = p ?? 0; return;
      case 'sb': para.sb = p ?? 0; return;
      case 'sa': para.sa = p ?? 0; return;
      case 'sl': para.sl = p ?? 0; return;
      case 'slmult': para.slmult = p ?? 0; return;
      case 'ls': para.ls = p ?? 0; return;
      case 'ilvl': para.ilvl = Math.min(8, p ?? 0); return;
      case 's': para.s = p ?? 0; return;
      case 'pagebb': para.pagebb = true; return;
      case 'outlinelevel': para.outline = p ?? -1; return;
      case 'pnlvlblt': para.pnBullet = true; return;
      case 'pnlvlbody': case 'pndec': para.pnNum = true; return;
      // знак
      case 'b': g.b = p !== 0; return;
      case 'i': g.i = p !== 0; return;
      case 'ul': case 'uld': case 'uldb': case 'ulw': g.ul = p !== 0; return;
      case 'ulnone': g.ul = false; return;
      case 'strike': case 'striked': g.strike = p !== 0; return;
      case 'caps': case 'scaps': case 'shad': case 'outl': case 'embo': case 'impr': {
        const k = ({ caps: 'caps', scaps: 'smallcaps', shad: 'shadow', outl: 'outline', embo: 'emboss', impr: 'imprint' } as Record<string, string>)[w];
        g.fx = p === 0 ? g.fx.filter((x) => x !== k) : g.fx.includes(k) ? g.fx : [...g.fx, k];
        return;
      }
      case 'super': g.pos = 'sup'; return;
      case 'sub': g.pos = 'sub'; return;
      case 'nosupersub': g.pos = ''; return;
      case 'f': if (p !== undefined) { g.f = p; hexCp = fonts.get(p)?.cp ?? ansicp; } return;
      case 'fs': if (p) g.fs = p; return;
      case 'cf': g.cf = p ?? 0; return;
      case 'highlight': case 'cb': if (w === 'highlight') g.hl = p ?? 0; return;
      case 'v': g.hidden = p !== 0; return;
      // знаки-символы
      case 'emdash': addText('—'); return;
      case 'endash': addText('–'); return;
      case 'emspace': case 'enspace': addText(' '); return;
      case 'bullet': addText('•'); return;
      case 'lquote': addText('‘'); return;
      case 'rquote': addText('’'); return;
      case 'ldblquote': addText('“'); return;
      case 'rdblquote': addText('”'); return;
      case 'chftn': return;
      // страница
      case 'paperw': if (!paperW) paperW = p ?? 0; return;
      case 'paperh': if (!paperH) paperH = p ?? 0; return;
      case 'margl': if (!marg.l) marg.l = p ?? 0; return;
      case 'margr': if (!marg.r) marg.r = p ?? 0; return;
      case 'margt': if (!marg.t) marg.t = p ?? 0; return;
      case 'margb': if (!marg.b) marg.b = p ?? 0; return;
      case 'landscape': landscape = true; return;
      case 'sectd': sects++; sec = {}; return;
      case 'pgwsxn': if (p) sec.w = p; return;
      case 'pghsxn': if (p) sec.h = p; return;
      case 'lndscpsxn': sec.land = true; return;
      case 'marglsxn': if (p !== undefined) sec.l = p; return;
      case 'margrsxn': if (p !== undefined) sec.r = p; return;
      case 'margtsxn': if (p !== undefined) sec.t = p; return;
      case 'margbsxn': if (p !== undefined) sec.b = p; return;
      case 'cols': if (p) sec.cols = p; return;
      case 'colsx': if (p) sec.colsx = p; return;
      case 'tposx': tposCur = tposCur ?? { x: 0, y: 0, hr: '', vr: '', dist: [0, 0, 0, 0] }; tposCur.x = p ?? 0; return;
      case 'tposy': tposCur = tposCur ?? { x: 0, y: 0, hr: '', vr: '', dist: [0, 0, 0, 0] }; tposCur.y = p ?? 0; return;
      case 'tphpg': case 'tphmrg': case 'tphcol': tposCur = tposCur ?? { x: 0, y: 0, hr: '', vr: '', dist: [0, 0, 0, 0] }; tposCur.hr = w.slice(3); return;
      case 'tpvpg': case 'tpvmrg': case 'tpvpara': tposCur = tposCur ?? { x: 0, y: 0, hr: '', vr: '', dist: [0, 0, 0, 0] }; tposCur.vr = w.slice(3); return;
      case 'tdfrmtxtTop': case 'tdfrmtxtBottom': case 'tdfrmtxtLeft': case 'tdfrmtxtRight': tposCur = tposCur ?? { x: 0, y: 0, hr: '', vr: '', dist: [0, 0, 0, 0] }; tposCur.dist[['tdfrmtxtTop', 'tdfrmtxtBottom', 'tdfrmtxtLeft', 'tdfrmtxtRight'].indexOf(w)] = p ?? 0; return;
      default: return;
    }
  };

  const flushIfAny = (): void => { if (sink.inline.length) { flushPara(); } };
  const placeTableIfNeeded = (): void => { if (!para.intbl && sink.rows.length && !rowOpen) placeTable(); };

  const onGroupEnd = (inner: Gs): void => {
    // Завершение разборщиков назначений.
    if (inner.dest === 'fontentry' && fontDef) { fonts.set(fontDef.num, { name: fontDef.name.replace(/;$/, '').trim(), cp: fontDef.cp }); fontDef = null; }
    else if (inner.dest === 'colortbl') { /* цвета заносятся по «;» */ }
    else if (inner.dest === 'liststyle' && listDef) { listLevels.set(listDef.id, listDef.levels); listDef = null; }
    else if (inner.dest === 'ovrentry' && ovr) { if (ovr.ls) overrides.set(ovr.ls, ovr.listid); ovr = null; }
    else if (inner.dest === 'stylesheet') { /* названия — по «;» */ }
    else if (inner.dest === 'bkm') { if (bkmName.trim() && sink === main) sink.inline.push(schema.nodes.bookmark.create({ name: bkmName.trim() })); bkmName = ''; }
    else if (inner.dest === 'pict' && pic) {
      const p = pic; pic = null;
      if (p.type === 'pngblip' || p.type === 'jpegblip') {
        const bytes2 = new Uint8Array(Math.floor(p.hex.length / 2));
        for (let k = 0; k < bytes2.length; k++) bytes2[k] = parseInt(p.hex.slice(k * 2, k * 2 + 2), 16);
        let bin = '';
        for (let k = 0; k < bytes2.length; k += 8192) bin += String.fromCharCode(...bytes2.subarray(k, k + 8192));
        const w = p.gw ? Math.round(p.gw / 15) : p.w ? Math.round(p.w / 26.46) : null, h = p.gh ? Math.round(p.gh / 15) : p.h ? Math.round(p.h / 26.46) : null;
        if (bytes2.length) {
          let float: Record<string, unknown> | null = null;
          let fw = w, fh = h;
          if (shp) {
            // Фигура с картинкой: размер по рамке фигуры, положение от страницы, поля или колонки, обтекание по \shpwr.
            const sw = Math.round((shp.r - shp.l) / 15), sh = Math.round((shp.b - shp.t) / 15);
            if (sw > 0 && sh > 0) { fw = sw; fh = sh; }
            const wrapped = shp.wr === 2 || shp.wr === 4 || shp.wr === 5;
            float = { mode: shp.behind ? 'behind' : wrapped ? 'wrap' : 'front', ...(wrapped ? { side: shp.l < 4000 ? 'left' : 'right' } : {}), hRel: shp.bx === 'page' ? 'page' : shp.bx === 'column' ? 'column' : 'margin', hOff: shp.l / 15, hAlign: null, vRel: shp.by === 'margin' ? 'margin' : shp.by === 'para' ? 'paragraph' : 'page', vOff: shp.t / 15, vAlign: null, dist: [0, 0, 12, 12] };
            shp = null;
          }
          sink.inline.push(schema.nodes.image.create({ src: `data:image/${p.type === 'pngblip' ? 'png' : 'jpeg'};base64,${btoa(bin)}`, alt: '', width: fw, height: fh, float }));
        }
      } else if (p.type) lose(`картинки в формате ${p.type === 'wmetafile' || p.type === 'emfblip' ? 'WMF/EMF' : p.type}`);
    }
    else if (inner.dest === 'header' || inner.dest === 'footer') {
      flushIfAny();
      const blocks = outBlocks(sink);
      const prev = sinkStack.pop();
      const target = inner.dest;
      const doc = blocks.length ? (schema.nodes.doc.create(null, blocks).toJSON() as HfDoc) : null;
      if (target === 'header') meta.hf.header = doc; else meta.hf.footer = doc;
      sink = prev?.sink ?? main;
      sink = main;
    }
    else if (inner.dest === 'footnote') {
      flushIfAny();
      const blocks = outBlocks(sink);
      const prev = sinkStack.pop();
      sink = prev?.sink ?? main;
      const content = blocks.map((b) => b.toJSON() as Record<string, unknown>);
      sink.inline.push(schema.nodes.footnote.create({ content, end: false }));
    }
  };

  while (i < n) {
    const c = src[i];
    if (c === '{') { flushHex(); const wasStyles = g.dest === 'stylesheet'; stack.push({ ...g }); i++; if (wasStyles) { styleNum = 0; styleName = ''; if (!baseKnown) { styleF = -1; styleFs = 0; styleCf = 0; } } continue; }
    if (c === '}') {
      flushHex();
      const inner = g;
      const parent = stack[stack.length - 1];
      // Обработчик назначения срабатывает один раз, на закрытии группы, где оно началось (не на вложенных группах с тем же назначением).
      if (!parent || parent.dest !== inner.dest) onGroupEnd(inner);
      g = stack.pop() ?? g;
      // Закрытие группы поля: сбрасываем его состояние.
      if (inner.dest === 'fldinst') {
        const ins = fldinst.trim();
        const h = /^HYPERLINK\s+"?([^"\s]+)"?/i.exec(ins);
        if (fieldKind) {
          if (h) fieldKind.href = h[1];
          else if (/^PAGE\b/i.test(ins)) { fieldKind.page = 'page'; sink.inline.push(schema.nodes.field.create({ kind: 'page' })); }
          else if (/^NUMPAGES\b/i.test(ins)) { fieldKind.page = 'pages'; sink.inline.push(schema.nodes.field.create({ kind: 'pages' })); }
        }
        fldinst = '';
      }
      if (inner.dest === 'fldrslt' && fieldKind) { fieldKind = null; }
      i++;
      continue;
    }
    if (c === '\\') {
      const d = src[i + 1];
      if (d === "'") {
        const h = src.slice(i + 2, i + 4);
        if (h.length === 2 && hex(h[0]) && hex(h[1])) {
          if (g.dest === 'fontentry' && fontDef) { fontDef.name += String.fromCharCode(parseInt(h, 16)); }
          else if (!g.hidden && (g.dest === 'main' || g.dest === 'fldrslt' || g.dest === 'header' || g.dest === 'footer' || g.dest === 'footnote')) { hexCp = fonts.get(g.f)?.cp ?? ansicp; hexBytes.push(parseInt(h, 16)); }
          i += 4;
          continue;
        }
        i++;
        continue;
      }
      if (d === '\\' || d === '{' || d === '}') { flushHex(); if (g.dest === 'fontentry' && fontDef) fontDef.name += d; else addText(d); i += 2; continue; }
      if (d === '*') { flushHex(); i += 2; // «\*»: неизвестное назначение пропускаем целиком, известные разбираются как обычно
        const m = /^\\([a-zA-Z]+)/.exec(src.slice(i, i + 40));
        const known = new Set(['fldinst', 'listtable', 'listoverridetable', 'pn', 'shppict', 'pnseclvl', 'falt', 'panose', 'footnote', 'ftnsep', 'aftnsep', 'ftnsepc', 'aftnsepc', 'ftncn', 'aftncn', 'bkmkstart', 'bkmkend', 'generator', 'listtext', 'pntext', 'atrfstart', 'annotation', 'revtbl', 'themedata', 'colorschememapping', 'latentstyles', 'datastore', 'xmlnstbl', 'userprops', 'xe', 'tc', 'shpinst', 'do', 'template', 'defchp', 'defpap', 'pgdsctbl', 'rsidtbl', 'mmathPr', 'private', 'wgrffmtfilter', 'protusertbl', 'object', 'pntxta', 'pntxtb', 'ftnalt', 'fname', 'listname', 'liststylename', 'levelnumbers', 'leveltext', 'listtemplateid', 'pnlvlblt']);
        if (!m || !known.has(m[1])) g.dest = 'skip';
        else if (m[1] === 'ftnalt') g.dest = 'skip';
        continue;
      }
      if (d === '~') { addText(' '); i += 2; continue; }
      if (d === '-') { i += 2; continue; }
      if (d === '_') { addText('‑'); i += 2; continue; }
      if (d === '\n' || d === '\r') { flushHex(); control('par', undefined); i += 2; continue; }
      const m = /^\\([a-zA-Z]+)(-?\d+)? ?/.exec(src.slice(i, i + 60));
      if (!m) { i++; continue; }
      i += m[0].length;
      const w = m[1], p = num(m[2]);
      if (w === 'u' && p !== undefined) {
        flushHex();
        const code = p < 0 ? p + 65536 : p;
        const ch = String.fromCodePoint(code);
        if (g.dest === 'fontentry' && fontDef) fontDef.name += ch; else if (code !== 0) addText(ch);
        // Пропуск запасных знаков после \uN (по \uc, обычно один: «\'3f» или «?»).
        let skip = g.uc;
        while (skip > 0 && i < n) {
          if (src[i] === '\\' && src[i + 1] === "'") { i += 4; skip--; }
          else if (src[i] === '\\' || src[i] === '{' || src[i] === '}') break;
          else { i++; skip--; }
        }
        continue;
      }
      flushHex();
      control(w, p);
      continue;
    }
    if (c === '\r' || c === '\n') { i++; continue; }
    // Обычный знак
    if (g.dest === 'pict') { if (hex(c)) { if (pic) pic.hex += c; } i++; continue; }
    if (g.dest === 'fontentry' && fontDef) { fontDef.name += c; i++; if (c === ';') { fonts.set(fontDef.num, { name: fontDef.name.replace(/;$/, '').trim(), cp: fontDef.cp }); fontDef = null; g.dest = 'fonttbl'; } continue; }
    if (g.dest === 'colortbl') {
      if (c === ';') { colors.push(colorDef.has ? `#${[colorDef.r, colorDef.g, colorDef.b].map((v) => v.toString(16).padStart(2, '0')).join('')}` : ''); colorDef = { r: 0, g: 0, b: 0, has: false }; }
      i++;
      continue;
    }
    if (g.dest === 'stylesheet') {
      if (c === ';' && styleNum >= 0) { styleNames.set(styleNum, styleName.trim()); if (styleNum === 0 && !baseKnown && styleFs) { baseKnown = true; baseFont = fonts.get(styleF >= 0 ? styleF : deff)?.name ?? ''; baseSize = styleFs / 2; baseColorIdx = styleCf; } styleNum = -1; styleName = ''; }
      else if (styleNum >= 0) styleName += c;
      i++;
      continue;
    }
    if (g.dest === 'fonttbl' || g.dest === 'listtable' || g.dest === 'listoverride' || g.dest === 'liststyle' || g.dest === 'ovrentry' || g.dest === 'skip' || g.dest === 'sv') { i++; continue; }
    if (g.dest === 'fldinst') { fldinst += c; i++; continue; }
    if (!baseKnown) { baseKnown = true; baseFont = fonts.get(g.f)?.name ?? ''; baseSize = g.fs / 2; baseColorIdx = g.cf; }
    // Текст: собираем подряд идущие знаки одним куском.
    let j = i;
    while (j < n && src[j] !== '\\' && src[j] !== '{' && src[j] !== '}' && src[j] !== '\r' && src[j] !== '\n') j++;
    headingNow = (() => { const nm = styleNames.get(para.s) ?? ''; return /^(?:heading|заголовок)\s*\d/i.test(nm) || (para.outline >= 0 && para.outline < 6); })();
    flushHex();
    const raw = src.slice(i, j);
    if (/[\u0080-ÿ]/.test(raw)) { hexCp = fonts.get(g.f)?.cp ?? ansicp; for (const ch of raw) { const code = ch.charCodeAt(0); if (code > 127) hexBytes.push(code); else { flushHex(); addText(ch); } } flushHex(); }
    else addText(raw);
    i = j;
  }
  flushHex();
  if (sink.inline.length) flushPara();
  if (sink.rows.length) placeTable();

  // Страницы разделов: параметры раздела поверх параметров документа.
  secs.push(sec);
  const pageFor = (k: number): PageSetup => {
    const c = secs[Math.min(k, secs.length - 1)] ?? {};
    let w = c.w ?? paperW, h = c.h ?? paperH;
    const land = c.w || c.h ? !!c.land : landscape;
    if (land && w < h) [w, h] = [h, w];
    const pg: PageSetup = { ...meta.page };
    if (w && h) { pg.w = w / 20; pg.h = h / 20; }
    const l = c.l ?? marg.l, r = c.r ?? marg.r, t = c.t ?? marg.t, b = c.b ?? marg.b;
    if (l || r || t || b) { pg.left = l / 20; pg.right = r / 20; pg.top = t / 20; pg.bottom = b / 20; }
    const cc = c.cols ?? cols;
    if (cc > 1) { pg.cols = cc; pg.colSpace = ((c.colsx ?? colsx) || 720) / 20; }
    return pg;
  };
  meta.page = pageFor(0);
  meta.defaults = { ...meta.defaults, font: baseFont || meta.defaults.font, size: baseSize || meta.defaults.size };
  let blocks = outBlocks(main);
  { let k = 0; blocks = blocks.map((b) => (b.type === schema.nodes.section_break ? schema.nodes.section_break.create({ page: pageFor(++k) }) : b)); while (blocks.length && blocks[blocks.length - 1].type === schema.nodes.section_break) blocks.pop(); }
  const doc = schema.nodes.doc.create(null, blocks.length ? blocks : [schema.nodes.paragraph.create()]);
  return { doc, meta, lossy: [...loss].map(([k, v]) => (v > 1 ? `${k} (${v})` : k)) };
}
