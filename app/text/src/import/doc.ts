// SPDX-License-Identifier: AGPL-3.0-or-later
// Собственный разбор Word 97–2003 (.doc), ADR-036, шаг 4. Контейнер CFB (`app/shared/src/cfb.ts`), потоки WordDocument, 0Table/1Table, Data.
// Переносится: текст по таблице кусков, абзацы и заголовки (по стилям), оформление знаков и абзацев, списки, таблицы
// (объединение ячеек), картинки png и jpeg в строке текста, ссылки и номер страницы (поля), сноски, закладки, верхний и
// нижний колонтитулы, размер и поля страницы. Что не перенесено, возвращается списком (`lossy`).
// Структуры и числа см. [MS-DOC]: FIB, Clx/Pcd, FKP (CHPX, PAPX), STSH, SPRM, LSTF/LVL, TDefTable, PICF, OfficeArt BLIP.

import type { Mark, Node as PMNode } from 'prosemirror-model';
import { schema } from '../schema';
import type { Float } from '../floats';
import { newMeta, type DocMeta, type HfDoc } from '../docx';
import { readCfb } from '../../../shared/src/cfb';
import { groupLists, type BlockItem } from './lists';

const u16 = (b: Uint8Array, i: number) => (i + 2 <= b.length ? b[i] | (b[i + 1] << 8) : 0);
const i16 = (b: Uint8Array, i: number) => { const v = u16(b, i); return v > 32767 ? v - 65536 : v; };
const u32 = (b: Uint8Array, i: number) => (i + 4 <= b.length ? (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0 : 0);

const CHARSET_CP: Record<number, string> = { 0: 'windows-1252', 204: 'windows-1251', 238: 'windows-1250', 161: 'windows-1253', 162: 'windows-1254', 177: 'windows-1255', 178: 'windows-1256', 186: 'windows-1257', 163: 'windows-1258', 222: 'windows-874', 255: 'ibm866' };
const decoders = new Map<string, TextDecoder>();
const decodeCp = (bytes: number[], label: string): string => {
  let d = decoders.get(label);
  if (!d) { try { d = new TextDecoder(label); } catch { d = new TextDecoder('windows-1252'); } decoders.set(label, d); }
  return d.decode(Uint8Array.from(bytes));
};

// ---- SPRM ----
interface Sprm { op: number; data: Uint8Array }
function parseSprms(g: Uint8Array): Sprm[] {
  const out: Sprm[] = [];
  let i = 0;
  while (i + 2 <= g.length) {
    const op = u16(g, i);
    i += 2;
    const spra = op >> 13;
    let len: number;
    switch (spra) {
      case 0: case 1: len = 1; break;
      case 2: case 4: case 5: len = 2; break;
      case 3: len = 4; break;
      case 7: len = 3; break;
      default: // 6: переменная длина
        if (op === 0xd608) { len = u16(g, i) + 2 - 1; /* cb включает себя: берём вместе с ним */ out.push({ op, data: g.subarray(i, Math.min(g.length, i + len + 1)) }); i += len + 1; continue; }
        len = i < g.length ? g[i] + 1 : 0;
        if (op === 0xc615 && g[i] === 255) len = 1 + 1 + g[i + 1] * 4 + 0;
    }
    out.push({ op, data: g.subarray(i, Math.min(g.length, i + len)) });
    i += len;
  }
  return out;
}

interface CP { bold?: boolean; italic?: boolean; strike?: boolean; ul?: boolean; ico?: number; cv?: string; hps?: number; ftc?: number; iss?: number; hl?: number; special?: boolean; pic?: number; vanish?: boolean; caps?: boolean }
interface PP { jc?: number; left?: number; right?: number; first?: number; before?: number; after?: number; line?: number; mult?: number; pb?: boolean; ilfo?: number; ilvl?: number; inTable?: boolean; ttp?: boolean; outlvl?: number; istd?: number; tdef?: Uint8Array; header?: boolean }

const ICO = ['', '#000000', '#0000ff', '#00ffff', '#00ff00', '#ff00ff', '#ff0000', '#ffff00', '#ffffff', '#000080', '#008080', '#008000', '#800080', '#800000', '#808000', '#808080', '#c0c0c0'];
const hex2 = (n: number) => n.toString(16).padStart(2, '0');

function applyChar(c: CP, sp: Sprm[]): void {
  const tog = (cur: boolean | undefined, v: number): boolean | undefined => (v === 0 ? false : v === 1 ? true : v === 0x81 ? !cur : cur);
  for (const s of sp) {
    const v = s.data[0];
    switch (s.op) {
      case 0x0835: c.bold = tog(c.bold, v); break;
      case 0x0836: c.italic = tog(c.italic, v); break;
      case 0x0837: c.strike = tog(c.strike, v); break;
      case 0x2a3e: c.ul = v !== 0; break;
      case 0x2a42: c.ico = v; break;
      case 0x6870: if (s.data.length >= 4 && !(s.data[3] === 0xff && s.data[0] === 0xff && s.data[1] === 0xff && s.data[2] === 0xff)) c.cv = `#${hex2(s.data[0])}${hex2(s.data[1])}${hex2(s.data[2])}`; break;
      case 0x4a43: c.hps = u16(s.data, 0); break;
      case 0x4a4f: c.ftc = u16(s.data, 0); break;
      case 0x2a48: c.iss = v; break;
      case 0x2a0c: c.hl = v; break;
      case 0x0855: c.special = v === 1; break;
      case 0x6a03: c.pic = u32(s.data, 0); break;
      case 0x0802: c.vanish = tog(c.vanish, v); break;
      case 0x083c: c.caps = tog(c.caps, v); break;
      default: break;
    }
  }
}

function applyPara(p: PP, sp: Sprm[]): void {
  for (const s of sp) {
    const v = s.data[0];
    switch (s.op) {
      case 0x4600: p.istd = u16(s.data, 0); break;
      case 0x2461: case 0x2403: p.jc = v; break;
      case 0x845e: case 0x840f: p.left = i16(s.data, 0); break;
      case 0x845d: case 0x840e: p.right = i16(s.data, 0); break;
      case 0x8460: case 0x8411: p.first = i16(s.data, 0); break;
      case 0xa413: case 0xa414 - 1: p.before = u16(s.data, 0); break;
      case 0xa414: p.after = u16(s.data, 0); break;
      case 0x6412: p.line = i16(s.data, 0); p.mult = u16(s.data, 2); break;
      case 0x2407: p.pb = v === 1; break;
      case 0x460b: p.ilfo = u16(s.data, 0); break;
      case 0x260a: p.ilvl = v; break;
      case 0x2416: p.inTable = v === 1; break;
      case 0x2417: p.ttp = v === 1; break;
      case 0x2640: p.outlvl = v; break;
      case 0xd608: p.tdef = s.data; break;
      case 0x3403: case 0x3404: p.header = v === 1; break;
      default: break;
    }
  }
}

interface Style { sti: number; name: string; base: number; stk: number; pg: Uint8Array | null; cg: Uint8Array | null }
interface Run<T> { from: number; to: number; v: T }
interface Piece { cp0: number; cp1: number; byte0: number; comp: boolean }
interface FontEnt { name: string; chs: number }
interface Level { ordered: boolean; fmt: string; start: number }
interface TableCell { nodes: PMNode[]; h: number; v: number; w: number; border: boolean }
interface TableRow { cells: TableCell[]; edges: number[]; header: boolean }

export interface DocResult { doc: PMNode; meta: DocMeta; lossy: string[] }

const NFC: Record<number, { ordered: boolean; fmt: string }> = { 0: { ordered: true, fmt: 'decimal' }, 1: { ordered: true, fmt: 'upperRoman' }, 2: { ordered: true, fmt: 'lowerRoman' }, 3: { ordered: true, fmt: 'upperLetter' }, 4: { ordered: true, fmt: 'lowerLetter' }, 23: { ordered: false, fmt: 'bullet' }, 255: { ordered: false, fmt: 'bullet' } };

export function importDoc(bytes: Uint8Array): DocResult {
  const cfb = readCfb(bytes);
  const wd = cfb.streams.get('WordDocument');
  if (!wd || wd.length < 160) throw new Error('в файле нет потока WordDocument');
  if (u16(wd, 0) !== 0xa5ec) throw new Error('неверная сигнатура Word (FIB)');
  const flags = u16(wd, 10);
  if (flags & 0x0100) throw new Error('документ защищён паролем (шифрование), открыть его нельзя');
  const table = cfb.streams.get(flags & 0x0200 ? '1Table' : '0Table') ?? cfb.streams.get('0Table') ?? cfb.streams.get('1Table');
  if (!table) throw new Error('в файле нет таблицы форматирования (0Table или 1Table)');
  const data = cfb.streams.get('Data') ?? new Uint8Array(0);
  const loss = new Map<string, number>();
  const lose = (w: string, n = 1) => loss.set(w, (loss.get(w) ?? 0) + n);

  // ---- FIB ----
  const csw = u16(wd, 32);
  const lw = 34 + csw * 2 + 2;
  const cslw = u16(wd, 34 + csw * 2);
  const ccp = { text: u32(wd, lw + 12), ftn: u32(wd, lw + 16), hdd: u32(wd, lw + 20), atn: u32(wd, lw + 28), edn: u32(wd, lw + 32), txbx: u32(wd, lw + 36), hdrTxbx: u32(wd, lw + 40) };
  const fcb = lw + cslw * 4 + 2;
  const nPairs = u16(wd, lw + cslw * 4);
  const fcLcb = (i: number): [number, number] => (i < nPairs ? [u32(wd, fcb + i * 8), u32(wd, fcb + i * 8 + 4)] : [0, 0]);

  // ---- Clx: таблица кусков ----
  const [fcClx, lcbClx] = fcLcb(33);
  let plcPcd: Uint8Array | null = null;
  for (let i = fcClx; i < fcClx + lcbClx && i < table.length;) {
    const t = table[i];
    if (t === 1) i += 3 + u16(table, i + 1);
    else if (t === 2) { const l = u32(table, i + 1); plcPcd = table.subarray(i + 5, i + 5 + l); break; }
    else break;
  }
  if (!plcPcd) throw new Error('нет таблицы кусков текста (Clx)');
  const nPieces = Math.floor((plcPcd.length - 4) / 12);
  const pieces: Piece[] = [];
  for (let k = 0; k < nPieces; k++) {
    const cp0 = u32(plcPcd, k * 4), cp1 = u32(plcPcd, (k + 1) * 4);
    const fc = u32(plcPcd, (nPieces + 1) * 4 + k * 8 + 2);
    const comp = (fc & 0x40000000) !== 0;
    const real = fc & 0x3fffffff;
    pieces.push({ cp0, cp1, byte0: comp ? Math.floor(real / 2) : real, comp });
  }
  const totalCp = pieces.length ? pieces[pieces.length - 1].cp1 : 0;
  const uni = new Uint16Array(totalCp);
  const compFlag = new Uint8Array(totalCp);
  for (const p of pieces) {
    for (let cp = p.cp0; cp < p.cp1 && cp < totalCp; cp++) {
      const o = p.byte0 + (cp - p.cp0) * (p.comp ? 1 : 2);
      if (o >= wd.length) { uni[cp] = 0x0d; continue; }
      uni[cp] = p.comp ? wd[o] : wd[o] | (wd[o + 1] << 8);
      compFlag[cp] = p.comp ? 1 : 0;
    }
  }
  /** Байтовая позиция в WordDocument → позиция знака (CP). */
  const fcToCp = (fc: number): number => {
    for (const p of pieces) {
      const len = (p.cp1 - p.cp0) * (p.comp ? 1 : 2);
      if (fc >= p.byte0 && fc < p.byte0 + len) return p.cp0 + (fc - p.byte0) / (p.comp ? 1 : 2);
    }
    return -1;
  };

  // ---- шрифты ----
  const fonts: FontEnt[] = [];
  const [fcFfn, lcbFfn] = fcLcb(15);
  if (lcbFfn > 4) {
    const cData = u16(table, fcFfn);
    let p = fcFfn + 4;
    for (let i = 0; i < cData && p < fcFfn + lcbFfn && p < table.length; i++) {
      const len = table[p];
      const e = p + 1;
      let name = '';
      for (let k = e + 39; k + 1 < e + len + 1 && k + 1 < table.length; k += 2) { const ch = u16(table, k); if (!ch) break; name += String.fromCharCode(ch); }
      fonts.push({ name, chs: table[e + 3] ?? 0 });
      p += 1 + len;
    }
  }

  // ---- стили ----
  const styles: (Style | null)[] = [];
  const [fcStsh, lcbStsh] = fcLcb(1);
  if (lcbStsh > 4) {
    const cbStshi = u16(table, fcStsh);
    const cstd = u16(table, fcStsh + 2), cbBase = u16(table, fcStsh + 4) || 10;
    let p = fcStsh + 2 + cbStshi;
    for (let i = 0; i < cstd && p + 2 <= table.length; i++) {
      const cb = u16(table, p);
      p += 2;
      if (!cb) { styles.push(null); continue; }
      const std = table.subarray(p, p + cb);
      p += cb;
      const w0 = u16(std, 0), w1 = u16(std, 2);
      const stk = w1 & 0xf, base = w1 >> 4;
      let q = cbBase;
      const cch = u16(std, q);
      let name = '';
      for (let k = 0; k < cch; k++) name += String.fromCharCode(u16(std, q + 2 + k * 2));
      q += 2 + (cch + 1) * 2;
      const upx: Uint8Array[] = [];
      const cupx = u16(std, 4) & 0xf;
      for (let k = 0; k < cupx && q + 2 <= std.length; k++) {
        if (q % 2) q++;
        const n = u16(std, q);
        upx.push(std.subarray(q + 2, q + 2 + n));
        q += 2 + n;
      }
      let pg: Uint8Array | null = null, cg: Uint8Array | null = null;
      if (stk === 1) { pg = upx[0] ? upx[0].subarray(2) : null; cg = upx[1] ?? null; } else if (stk === 2) cg = upx[0] ?? null;
      styles.push({ sti: w0 & 0xfff, name, base: base === 0xfff ? -1 : base, stk, pg, cg });
    }
  }
  const chainOf = (istd: number): Style[] => {
    const out: Style[] = [];
    const seen = new Set<number>();
    for (let s = istd; s >= 0 && s < styles.length && !seen.has(s) && styles[s]; s = styles[s]!.base) { seen.add(s); out.unshift(styles[s]!); }
    return out;
  };
  const styleChar = (istd: number): CP => { const c: CP = {}; for (const s of chainOf(istd)) if (s.cg) applyChar(c, parseSprms(s.cg)); return c; };
  const styleParaP = (istd: number): PP => { const p: PP = {}; for (const s of chainOf(istd)) if (s.pg) applyPara(p, parseSprms(s.pg)); return p; };

  // ---- FKP: оформление знаков и абзацев ----
  const readPlcBte = (idx: number): { fcs: number[]; pns: number[] } => {
    const [fc, lcb] = fcLcb(idx);
    const n = Math.floor((lcb - 4) / 8);
    const fcs: number[] = [], pns: number[] = [];
    for (let k = 0; k <= n; k++) fcs.push(u32(table, fc + k * 4));
    for (let k = 0; k < n; k++) pns.push(u32(table, fc + (n + 1) * 4 + k * 4) & 0x3fffff);
    return { fcs, pns };
  };
  const chRuns: Run<Uint8Array>[] = [];
  const bteC = readPlcBte(12);
  for (const pn of bteC.pns) {
    const off = pn * 512;
    if (off + 512 > wd.length) continue;
    const crun = wd[off + 511];
    for (let k = 0; k < crun; k++) {
      const fc0 = u32(wd, off + k * 4), fc1 = u32(wd, off + (k + 1) * 4);
      const o = wd[off + (crun + 1) * 4 + k] * 2;
      const cb = o ? wd[off + o] : 0;
      const c0 = fcToCp(fc0);
      if (c0 < 0) continue;
      chRuns.push({ from: c0, to: c0 + (fc1 - fc0) / (compAt(c0) ? 1 : 2), v: o ? wd.subarray(off + o + 1, off + o + 1 + cb) : new Uint8Array(0) });
    }
  }
  function compAt(cp: number): boolean { return cp < totalCp && compFlag[cp] === 1; }
  chRuns.sort((a, b) => a.from - b.from);
  const paRuns: Run<{ istd: number; g: Uint8Array }>[] = [];
  const bteP = readPlcBte(13);
  for (const pn of bteP.pns) {
    const off = pn * 512;
    if (off + 512 > wd.length) continue;
    const cpara = wd[off + 511];
    for (let k = 0; k < cpara; k++) {
      const fc0 = u32(wd, off + k * 4), fc1 = u32(wd, off + (k + 1) * 4);
      const bo = wd[off + (cpara + 1) * 4 + k * 13] * 2;
      let cb = bo ? wd[off + bo] : 0;
      let st = off + bo + 1;
      if (bo && cb === 0) { cb = wd[off + bo + 1] * 2; st = off + bo + 2; } else cb = cb * 2 - 1;
      const c0 = fcToCp(fc0);
      if (c0 < 0) continue;
      paRuns.push({ from: c0, to: c0 + (fc1 - fc0) / (compAt(c0) ? 1 : 2), v: bo ? { istd: u16(wd, st), g: wd.subarray(st + 2, st + Math.max(2, cb)) } : { istd: 0, g: new Uint8Array(0) } });
    }
  }
  paRuns.sort((a, b) => a.from - b.from);
  const findRun = <T>(runs: Run<T>[], cp: number): Run<T> | null => {
    let lo = 0, hi = runs.length - 1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (cp < runs[m].from) hi = m - 1; else if (cp >= runs[m].to) lo = m + 1; else return runs[m];
    }
    return null;
  };
  const charProps = (cp: number, istd: number): CP => {
    const c = styleChar(istd);
    const r = findRun(chRuns, cp);
    if (r) {
      const sp = parseSprms(r.v);
      // стиль знаков (sprmCIstd) применяется до прямых свойств
      const cs = sp.find((s) => s.op === 0x4a30);
      if (cs) applyChar(c, parseSprms(styles[u16(cs.data, 0)]?.cg ?? new Uint8Array(0)));
      applyChar(c, sp);
    }
    return c;
  };
  const paraProps = (cp: number): PP => {
    const r = findRun(paRuns, cp);
    const istd = r?.v.istd ?? 0;
    const p = styleParaP(istd);
    p.istd = istd;
    if (r) applyPara(p, parseSprms(r.v.g));
    return p;
  };

  // ---- списки ----
  const listLevels = new Map<number, Level[]>(); // lsid → уровни
  const lfoToLsid: number[] = [];
  {
    const [fc, lcb] = fcLcb(73);
    if (lcb > 2) {
      const cLst = u16(table, fc);
      let p = fc + 2;
      const lstf: { lsid: number; simple: boolean }[] = [];
      for (let i = 0; i < cLst; i++) { lstf.push({ lsid: u32(table, p), simple: (table[p + 26] & 1) === 1 }); p += 28; }
      for (const l of lstf) {
        const levels: Level[] = [];
        const nLv = l.simple ? 1 : 9;
        for (let k = 0; k < nLv && p + 28 <= table.length; k++) {
          const start = u32(table, p) | 0, nfc = table[p + 4];
          const cbChpx = table[p + 24], cbPapx = table[p + 25];
          p += 28 + cbPapx + cbChpx;
          const cch = u16(table, p);
          p += 2 + cch * 2;
          levels.push({ ...(NFC[nfc] ?? { ordered: false, fmt: 'bullet' }), start: start || 1 });
        }
        listLevels.set(l.lsid, levels);
      }
    }
    const [fcL, lcbL] = fcLcb(74);
    if (lcbL > 4) {
      const n = u32(table, fcL);
      for (let i = 0; i < n; i++) lfoToLsid.push(u32(table, fcL + 4 + i * 16));
    }
  }

  // ---- страница ----
  const meta = newMeta();
  {
    const [fc, lcb] = fcLcb(6);
    const n = Math.floor((lcb - 4) / 16);
    if (n >= 1) {
      const sepx = u32(table, fc + (n + 1) * 4 + 2);
      if (sepx !== 0xffffffff && sepx + 2 <= wd.length) {
        const cb = u16(wd, sepx);
        const page = { ...meta.page };
        let landscape = false;
        for (const s of parseSprms(wd.subarray(sepx + 2, sepx + 2 + cb))) {
          if (s.op === 0xb01f) page.w = u16(s.data, 0) / 20;
          else if (s.op === 0xb020) page.h = u16(s.data, 0) / 20;
          else if (s.op === 0xb021) page.left = u16(s.data, 0) / 20;
          else if (s.op === 0xb022) page.right = u16(s.data, 0) / 20;
          else if (s.op === 0x9023) page.top = i16(s.data, 0) / 20;
          else if (s.op === 0x9024) page.bottom = i16(s.data, 0) / 20;
          else if (s.op === 0x301d) landscape = s.data[0] === 2;
          else if (s.op === 0x5032) { const c = u16(s.data, 0) + 1; if (c > 1) page.cols = c; }
          else if (s.op === 0x900c) page.colSpace = u16(s.data, 0) / 20;
        }
        void landscape;
        meta.page = page;
      }
    }
    if (n > 1) lose(`разделы (${n}): размер страницы, поля и колонки взяты у первого`);
  }

  // ---- картинки ----
  /** Первая картинка (BLIP) среди записей OfficeArt [from, to): готовая ссылка data: для PNG и JPEG, иначе null с пометкой о потере. */
  const blipIn = (buf: Uint8Array, from: number, to: number): string | null => {
    let found: { type: string; bytes: Uint8Array } | null = null;
    const walkRec = (from: number, to: number, depth: number): void => {
      let p = from;
      while (p + 8 <= to && !found && depth < 8) {
        const vi = u16(buf, p), type = u16(buf, p + 2), len = u32(buf, p + 4);
        const body = p + 8;
        if (type === 0xf01d || type === 0xf01e || type === 0xf02a || type === 0xf01f || type === 0xf01a || type === 0xf01b || type === 0xf01c || type === 0xf029) {
          const inst = vi >> 4;
          let skip = 16;
          if (type === 0xf01e && inst === 0x6e1) skip = 32;
          if ((type === 0xf01d || type === 0xf02a) && (inst === 0x46b || inst === 0x6e3)) skip = 32;
          const raw = buf.subarray(body + skip + 1, Math.min(to, body + len));
          if (type === 0xf01e) found = { type: 'png', bytes: raw };
          else if (type === 0xf01d || type === 0xf02a) found = { type: 'jpeg', bytes: raw };
          else found = { type: type === 0xf01f ? 'bmp' : 'emf-wmf', bytes: raw };
        } else if (type === 0xf007) walkRec(body + 36 + buf[body + 33], Math.min(to, body + len), depth + 1); // FBSE: заголовок 36 байт, имя, затем сама картинка (BLIP)
        else if ((vi & 0xf) === 0xf) walkRec(body, Math.min(to, body + len), depth + 1);
        p = body + len;
      }
    };
    walkRec(from, Math.min(to, buf.length), 0);
    if (!found) return null;
    const f = found as { type: string; bytes: Uint8Array };
    if (f.type !== 'png' && f.type !== 'jpeg') { lose(`картинки в формате ${f.type === 'bmp' ? 'BMP/DIB' : 'WMF/EMF'}`); return null; }
    let bin = '';
    for (let i = 0; i < f.bytes.length; i += 8192) bin += String.fromCharCode(...f.bytes.subarray(i, i + 8192));
    return `data:image/${f.type};base64,${btoa(bin)}`;
  };

  const blipAt = (loc: number): { src: string; w: number | null; h: number | null } | null => {
    if (loc + 68 > data.length) return null;
    const lcb = u32(data, loc), cbHeader = u16(data, loc + 4);
    const dxa = u16(data, loc + 28), dya = u16(data, loc + 30), mx = u16(data, loc + 32), my = u16(data, loc + 34);
    const end = Math.min(data.length, loc + lcb);
    const img = blipIn(data, loc + cbHeader, end);
    if (!img) return null;
    const w = dxa && mx ? Math.round(((dxa * mx) / 1000 / 20) * (4 / 3)) : null, h = dya && my ? Math.round(((dya * my) / 1000 / 20) * (4 / 3)) : null;
    return { src: img, w, h };
  };

  /** Сколько надписей перенесено картинкой (остальные считаются потерей). */
  let boxesTaken = 0;
  /** Надпись, в которой лежит только картинка (так Word 2003 часто ставит логотип в бланке): её ссылка; с текстом — null. */
  const pictureOnlyBox = (index: number): string | null => {
    const [fcTx, lcbTx] = fcLcb(56);
    const count = Math.floor((lcbTx - 4) / 26);
    if (index < 1 || index >= count) return null;
    const start = ccp.text + ccp.ftn + ccp.hdd + ccp.atn + ccp.edn;
    const from = start + u32(table, fcTx + (index - 1) * 4), to = start + u32(table, fcTx + index * 4);
    let src: string | null = null;
    for (let cp = from; cp < to && cp < totalCp; cp++) {
      const ch = uni[cp];
      if (ch === 0x01) {
        const c = charProps(cp, paraProps(cp).istd ?? 0);
        const b = c.special && c.pic !== undefined ? blipAt(c.pic) : null;
        if (!b || src) return null;
        src = b.src;
      } else if (ch > 0x20) return null;
    }
    if (src) boxesTaken++;
    return src;
  };

  // ---- плавающие картинки: PlcfSpaMom (привязка по знаку 0x08) и хранилище фигур OfficeArt ([MS-DOC] 2.8.32, [MS-ODRAW]) ----
  const pictures = new Map<number, { src: string; w: number; h: number; float: Float }>();
  {
    const [fcSpa, lcbSpa] = fcLcb(40), [fcDgg, lcbDgg] = fcLcb(50);
    const n = lcbSpa > 4 ? Math.floor((lcbSpa - 4) / 30) : 0;
    if (n && lcbDgg > 8 && fcDgg + lcbDgg <= table.length) {
      const end = fcDgg + lcbDgg;
      const blips: { from: number; to: number; delay: number }[] = [];
      const shapes = new Map<number, number>(); // spid → номер картинки в хранилище (с 1)
      const textboxes = new Map<number, number>(); // spid → номер надписи (lTxid >> 16, с 1)
      const walk = (from: number, to: number, depth: number): void => {
        let p = from;
        while (p + 8 <= to && depth < 10) {
          const vi = u16(table, p), type = u16(table, p + 2), len = u32(table, p + 4), body = p + 8;
          if (type === 0xf007) blips.push({ from: body, to: Math.min(to, body + len), delay: u32(table, body + 28) });
          else if (type === 0xf004) {
            let spid = -1, pib = 0, txid = 0;
            for (let q = body; q + 8 <= Math.min(to, body + len);) {
              const v2 = u16(table, q), t2 = u16(table, q + 2), l2 = u32(table, q + 4);
              if (t2 === 0xf00a) spid = u32(table, q + 8);
              if (t2 === 0xf00b) for (let k = 0; k < (v2 >> 4); k++) { const id = u16(table, q + 8 + k * 6); if ((id & 0x3fff) === 0x104) pib = u32(table, q + 10 + k * 6); if ((id & 0x3fff) === 0x80) txid = u32(table, q + 10 + k * 6) >>> 16; }
              q += 8 + l2;
            }
            if (spid >= 0 && pib > 0) shapes.set(spid, pib);
            if (spid >= 0 && txid > 0) textboxes.set(spid, txid);
          } else if ((vi & 0xf) === 0xf) walk(body, Math.min(to, body + len), depth + 1);
          p = body + len;
        }
      };
      // Сначала общий контейнер (хранилище картинок), затем по рисунку на часть документа: байт-признак и DgContainer.
      let p = fcDgg;
      while (p + 8 <= end) {
        if ((u16(table, p + 2) & 0xff00) !== 0xf000) { p += 1; continue; }
        const len = u32(table, p + 4);
        walk(p, Math.min(end, p + 8 + len), 0);
        p += 8 + len;
      }
      for (let k = 0; k < n; k++) {
        const cp = u32(table, fcSpa + k * 4);
        const spa = fcSpa + (n + 1) * 4 + k * 26;
        const spid = u32(table, spa);
        const pib = shapes.get(spid);
        const rec = pib ? blips[pib - 1] : undefined;
        let src: string | null = null;
        if (rec) {
          const inline = rec.from + 36 + table[rec.from + 33] < rec.to;
          src = inline ? blipIn(table, rec.from + 36 + table[rec.from + 33], rec.to) : blipIn(wd, rec.delay, wd.length);
        } else if (textboxes.has(spid)) src = pictureOnlyBox(textboxes.get(spid)!);
        if (!src) continue;
        const i32 = (o: number) => u32(table, o) | 0;
        const x = i32(spa + 4), y = i32(spa + 8), w = i32(spa + 12) - x, h = i32(spa + 16) - y;
        const flags = u16(table, spa + 20);
        const bx = (flags >> 1) & 3, by = (flags >> 3) & 3, wr = (flags >> 5) & 0xf, below = !!(flags & 0x4000);
        const px = (tw: number) => Math.round(tw / 15);
        const float: Float = {
          mode: wr === 3 ? (below ? 'behind' : 'front') : 'wrap',
          hRel: bx === 1 ? 'page' : bx === 2 ? 'column' : 'margin', hOff: px(x), hAlign: null,
          vRel: by === 1 ? 'page' : by === 2 ? 'paragraph' : 'margin', vOff: px(y), vAlign: null,
          dist: [0, 0, 12, 12],
        };
        // «Сверху и снизу» или слишком широкая картинка: по координатам, текст идёт под ней (как при чтении docx).
        if (wr === 1 || (float.mode === 'wrap' && px(w) >= 560)) { float.mode = 'front'; float.reserve = true; }
        if (float.mode === 'wrap') float.side = px(x) > 280 ? 'right' : 'left';
        pictures.set(cp, { src, w: px(w), h: px(h), float });
      }
    }
  }

  // ---- сноски, закладки ----
  const noteRefs = new Map<number, number>();
  {
    const [fc, lcb] = fcLcb(2), [fcT, lcbT] = fcLcb(3);
    const n = Math.floor((lcb - 4) / 6);
    const nt = Math.floor(lcbT / 4) - 1;
    for (let k = 0; k < n && k < nt; k++) noteRefs.set(u32(table, fc + k * 4), k);
    void fcT;
  }
  const ftnText = (k: number): [number, number] => { const [fcT] = fcLcb(3); return [ccp.text + u32(table, fcT + k * 4), ccp.text + u32(table, fcT + (k + 1) * 4)]; };
  const bookmarks = new Map<number, string[]>();
  {
    const [fcN, lcbN] = fcLcb(21), [fcB, lcbB] = fcLcb(22);
    if (lcbN > 6 && lcbB > 4) {
      const cData = u16(table, fcN + 2);
      const names: string[] = [];
      let p = fcN + 6;
      for (let i = 0; i < cData && p + 2 <= table.length; i++) { const cch = u16(table, p); let s = ''; for (let k = 0; k < cch; k++) s += String.fromCharCode(u16(table, p + 2 + k * 2)); names.push(s); p += 2 + cch * 2; }
      const n = Math.floor((lcbB - 4) / 8);
      for (let k = 0; k < n && k < names.length; k++) { const cp = u32(table, fcB + k * 4); const a = bookmarks.get(cp) ?? []; a.push(names[k]); bookmarks.set(cp, a); }
    }
  }

  // ---- базовые свойства (стиль «Обычный») ----
  const normal = styleChar(0);
  const baseSize = (normal.hps ?? 20) / 2;
  const baseFont = fonts[normal.ftc ?? 0]?.name ?? '';
  meta.defaults = { ...meta.defaults, font: baseFont || meta.defaults.font, size: baseSize };

  const marksFor = (c: CP, heading: boolean, link: string | null): Mark[] => {
    const m: Mark[] = [];
    if (c.bold && !heading) m.push(schema.marks.strong.create());
    if (c.italic) m.push(schema.marks.em.create());
    if (c.ul) m.push(schema.marks.underline.create());
    if (c.strike) m.push(schema.marks.strike.create());
    if (c.iss === 1) m.push(schema.marks.sup.create());
    if (c.iss === 2) m.push(schema.marks.sub.create());
    const font = fonts[c.ftc ?? normal.ftc ?? 0]?.name ?? '';
    const size = (c.hps ?? normal.hps ?? 20) / 2;
    const color = c.cv ?? (c.ico ? ICO[c.ico] : '');
    const bg = c.hl ? ICO[c.hl] : '';
    const attrs = {
      font: font && font !== baseFont ? font : null,
      size: Math.abs(size - baseSize) > 0.01 ? size : null,
      color: color && color !== '#000000' ? color : null,
      bg: bg || null,
    };
    if (attrs.font || attrs.size || attrs.color || attrs.bg) m.push(schema.marks.textStyle.create(attrs));
    if (link) m.push(schema.marks.link.create({ href: link }));
    return m;
  };

  // ---- сборка одной истории (основной текст, колонтитул, сноска) ----
  const buildStory = (c0: number, c1: number, opts: { footnotes: boolean; dropLeadingMark?: boolean }): PMNode[] => {
    const items: BlockItem[] = [];
    let inl: PMNode[] = [];
    let pendingBreak = false;
    let rows: TableRow[] = [];
    let curCells: TableCell[] = [];
    let curNodes: PMNode[] = [];
    let curBorder = false;
    const fieldStack: { instr: string; phase: 'instr' | 'result'; kind: 'page' | 'pages' | 'link' | 'other'; href: string | null }[] = [];
    let heading = false;
    const decodeRun = (from: number, to: number, c: CP): string => {
      let s = '';
      const chs = fonts[c.ftc ?? normal.ftc ?? 0]?.chs ?? 0;
      const label = CHARSET_CP[chs] ?? 'windows-1252';
      let bytesRun: number[] = [];
      const flush = () => { if (bytesRun.length) { s += decodeCp(bytesRun, label); bytesRun = []; } };
      for (let cp = from; cp < to; cp++) {
        const ch = uni[cp];
        if (compFlag[cp]) { if (ch < 0x80 && ch >= 0x20) { flush(); s += String.fromCharCode(ch); } else bytesRun.push(ch); }
        else { flush(); s += String.fromCharCode(ch); }
      }
      flush();
      return s;
    };
    const topField = () => fieldStack[fieldStack.length - 1];
    const emit = (s: string, c: CP): void => {
      if (!s) return;
      const f = topField();
      if (f && f.phase === 'instr') { f.instr += s; return; }
      if (f && f.phase === 'result' && (f.kind === 'page' || f.kind === 'pages')) return;
      const link = [...fieldStack].reverse().find((x) => x.kind === 'link')?.href ?? null;
      inl.push(schema.text(s, marksFor(c, heading, link)));
    };
    const classify = (f: { instr: string; phase: string; kind: string; href: string | null }): void => {
      const ins = f.instr.trim();
      const h = /^HYPERLINK\s+(?:\\[a-z]\s+)*"?([^"\s]+)"?/i.exec(ins);
      if (h && !/\\l\s/i.test(ins)) { f.kind = 'link'; f.href = h[1]; }
      else if (/^PAGE\b/i.test(ins)) { f.kind = 'page'; inl.push(schema.nodes.field.create({ kind: 'page' })); }
      else if (/^NUMPAGES\b/i.test(ins)) { f.kind = 'pages'; inl.push(schema.nodes.field.create({ kind: 'pages' })); }
      else f.kind = 'other';
    };
    const flushPara = (term: number, cpTerm: number): void => {
      const pp = paraProps(cpTerm);
      const st = styles[pp.istd ?? 0];
      const nm = st?.name ?? '';
      const hm = st && st.sti >= 1 && st.sti <= 9 ? st.sti : /^(?:heading|заголовок)\s*(\d)/i.exec(nm)?.[1] ? Number(/^(?:heading|заголовок)\s*(\d)/i.exec(nm)![1]) : 0;
      const level = hm || (pp.outlvl !== undefined && pp.outlvl < 6 ? pp.outlvl + 1 : 0);
      const attrs: Record<string, unknown> = {
        align: pp.jc === 1 ? 'center' : pp.jc === 2 ? 'right' : pp.jc === 3 || pp.jc === 4 ? 'justify' : null,
        indent: pp.left && pp.left > 0 ? Math.round((pp.left / 20) * 10) / 10 : null,
        first: pp.first ? Math.round((pp.first / 20) * 10) / 10 : null,
        before: pp.before ? Math.round((pp.before / 20) * 10) / 10 : null,
        after: pp.after ? Math.round((pp.after / 20) * 10) / 10 : null,
        line: pp.mult === 1 && pp.line && Math.abs(pp.line - 240) > 6 ? Math.round((pp.line / 240) * 100) / 100 : null,
        pageBreakBefore: !!pp.pb || pendingBreak,
      };
      pendingBreak = false;
      const content = inl;
      inl = [];
      const node = level ? schema.nodes.heading.create({ ...attrs, level }, content) : schema.nodes.paragraph.create(attrs, content);
      heading = false;
      if (pp.inTable) {
        if (term === 7 && pp.ttp) {
          // Конец строки: свойства таблицы лежат в этом абзаце.
          const td = pp.tdef;
          const edges: number[] = [];
          const flags: { h: number; v: number; border: boolean }[] = [];
          if (td && td.length > 3) {
            const itc = td[2];
            for (let k = 0; k <= itc; k++) edges.push(i16(td, 3 + k * 2));
            for (let k = 0; k < itc; k++) {
              const o = 3 + (itc + 1) * 2 + k * 20;
              const g = u16(td, o);
              const brc = o + 4 < td.length ? td[o + 4] : 0;
              flags.push({ h: g & 3, v: (g >> 6) & 3, border: brc !== 0 && brc !== 0xff });
            }
          }
          const cells = curCells.map((c, k) => ({ ...c, h: flags[k]?.h ?? 0, v: flags[k]?.v ?? 0, border: flags[k]?.border ?? false, w: edges.length > k + 1 ? edges[k + 1] - edges[k] : 0 }));
          rows.push({ cells, edges, header: !!pp.header });
          curCells = []; curNodes = []; curBorder = false;
          return;
        }
        curNodes.push(node);
        if (term === 7) { curCells.push({ nodes: curNodes, h: 0, v: 0, w: 0, border: curBorder }); curNodes = []; }
        return;
      }
      if (rows.length) { const t = buildTable(rows); rows = []; if (t) items.push({ node: t }); }
      const item: BlockItem = { node };
      const ilfo = pp.ilfo ?? 0;
      if (ilfo > 0 && ilfo < 0x7ff) {
        const lv = listLevels.get(lfoToLsid[ilfo - 1] ?? -1)?.[Math.min(8, pp.ilvl ?? 0)];
        item.list = { id: ilfo, level: Math.min(8, pp.ilvl ?? 0), ordered: lv?.ordered ?? false, fmt: lv?.fmt ?? 'bullet', start: lv?.start ?? 1 };
      }
      items.push(item);
    };
    const buildTable = (rs: TableRow[]): PMNode | null => {
      const bounds = [...new Set(rs.flatMap((r) => r.edges))].sort((a, b) => a - b);
      type PC = { cell: TableCell; col: number; span: number; rowspan: number };
      const placed: PC[][] = rs.map((r) => r.cells.map((c, k) => { const l = r.edges[k] ?? 0; const col = Math.max(0, bounds.indexOf(l)); const rr = r.edges[k + 1] ?? l; return { cell: c, col, span: Math.max(1, bounds.indexOf(rr) - col), rowspan: 1 }; }));
      for (const row of placed) for (let k = 0; k < row.length; k++) if (row[k].cell.h === 2 && k > 0) { row[k - 1].span += row[k].span; row.splice(k, 1); k--; }
      for (let ri = 1; ri < placed.length; ri++) for (let k = 0; k < placed[ri].length; k++) {
        if (placed[ri][k].cell.v !== 1) continue;
        for (let up = ri - 1; up >= 0; up--) { const o = placed[up].find((x) => x.col === placed[ri][k].col); if (o && o.cell.v !== 1) { o.rowspan++; break; } }
        placed[ri].splice(k, 1); k--;
      }
      const any = rs.some((r) => r.cells.some((c) => c.border));
      const trs = placed.map((row, ri) => schema.nodes.table_row.create({ header: rs[ri].header }, row.map((pc) => schema.nodes.table_cell.create({ colspan: pc.span, rowspan: pc.rowspan, colwidth: pc.span === 1 && pc.cell.w > 0 ? [Math.round(pc.cell.w / 15)] : null }, pc.cell.nodes.length ? pc.cell.nodes : [schema.nodes.paragraph.create()]))));
      void any;
      const t = schema.nodes.table.create({ borders: any }, trs.filter((r) => r.childCount));
      return t;
    };

    let segStart = c0;
    const flushText = (to: number): void => {
      // Текст отрезка [segStart, to) делится по границам оформления знаков.
      let a = segStart;
      while (a < to) {
        const r = findRun(chRuns, a);
        let b = r ? Math.min(to, r.to) : to;
        if (!r) { const next = chRuns.find((x) => x.from > a); if (next) b = Math.min(to, next.from); }
        const pp = paraProps(a);
        const st = styles[pp.istd ?? 0];
        heading = !!st && st.sti >= 1 && st.sti <= 9;
        const c = charProps(a, pp.istd ?? 0);
        if (!c.vanish) emit(decodeRun(a, b, c).replace(/\u0001|\u0002|\u0008/g, ''), c);
        a = b;
      }
    };
    for (let cp = c0; cp < c1 && cp < totalCp; cp++) {
      const ch = uni[cp];
      if (ch >= 0x20 && ch !== 0xfeff && !bookmarks.has(cp)) continue;
      if (bookmarks.has(cp) && opts.footnotes) { flushText(cp); segStart = cp; for (const n of bookmarks.get(cp)!) inl.push(schema.nodes.bookmark.create({ name: n })); }
      if (ch >= 0x20) continue;
      // управляющий знак: сначала накопленный текст
      flushText(cp);
      segStart = cp + 1;
      switch (ch) {
        case 0x0d: case 0x07: flushPara(ch, cp); break;
        case 0x0c: if (inl.length) flushPara(0x0d, cp); pendingBreak = true; break;
        case 0x09: emit('\t', charProps(cp, paraProps(cp).istd ?? 0)); break;
        case 0x0b: if (!topField() || topField().phase === 'result') inl.push(schema.nodes.hard_break.create()); break;
        case 0x1e: emit('‑', charProps(cp, paraProps(cp).istd ?? 0)); break;
        case 0x13: fieldStack.push({ instr: '', phase: 'instr', kind: 'other', href: null }); break;
        case 0x14: { const f = topField(); if (f) { classify(f); f.phase = 'result'; } break; }
        case 0x15: { const f = fieldStack.pop(); if (f && f.phase === 'instr') { classify(f); } break; }
        case 0x01: {
          const c = charProps(cp, paraProps(cp).istd ?? 0);
          if (c.special && c.pic !== undefined && !(topField()?.phase === 'instr')) {
            const b = blipAt(c.pic);
            if (b) inl.push(schema.nodes.image.create({ src: b.src, alt: '', width: b.w, height: b.h }));
          }
          break;
        }
        case 0x02: {
          if (opts.footnotes && noteRefs.has(cp)) {
            const k = noteRefs.get(cp)!;
            const [a, b] = ftnText(k);
            const blocks = buildStory(a, b, { footnotes: false, dropLeadingMark: true });
            inl.push(schema.nodes.footnote.create({ content: blocks.map((x) => x.toJSON() as Record<string, unknown>), end: false }));
          }
          break;
        }
        case 0x08: {
          const pic = pictures.get(cp);
          if (pic) inl.push(schema.nodes.image.create({ src: pic.src, alt: '', width: pic.w, height: pic.h, float: pic.float }));
          else lose('картинки с обтеканием, фигуры и надписи (рисованные объекты)');
          break;
        }
        default: break;
      }
    }
    flushText(Math.min(c1, totalCp));
    if (inl.length) flushPara(0x0d, Math.min(c1, totalCp) - 1);
    if (rows.length) { const t = buildTable(rows); if (t) items.push({ node: t }); }
    void curBorder;
    let blocks = groupLists(items);
    if (opts.dropLeadingMark && blocks[0]?.type === schema.nodes.paragraph) {
      const first = blocks[0];
      const content: PMNode[] = [];
      first.forEach((n, _o, i) => { if (i === 0 && n.isText) { const t = (n.text ?? '').replace(/^\s+/, ''); if (t) content.push(schema.text(t, n.marks)); } else content.push(n); });
      blocks = [schema.nodes.paragraph.create(first.attrs, content), ...blocks.slice(1)];
    }
    return blocks;
  };

  // ---- сборка документа ----
  const mainBlocks = buildStory(0, ccp.text, { footnotes: true });
  const [fcHdd, lcbHdd] = fcLcb(11);
  if (lcbHdd >= 4 * 11) {
    const start = ccp.text + ccp.ftn;
    const hddCp = (i: number) => start + u32(table, fcHdd + i * 4);
    const story = (i: number): HfDoc => {
      const a = hddCp(i), b = hddCp(i + 1);
      if (b - a <= 1) return null;
      const blocks = buildStory(a, b, { footnotes: false });
      const only = blocks.every((x) => x.type === schema.nodes.paragraph && !x.textContent.trim() && x.childCount === 0);
      return blocks.length && !only ? (schema.nodes.doc.create(null, blocks).toJSON() as HfDoc) : null;
    };
    meta.hf.header = story(7);
    meta.hf.footer = story(9);
    // Колонтитулы чётных и первой страницы: потеря только если они отличаются от основных (LibreOffice пишет копии).
    const same = (a: HfDoc, b: HfDoc) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    if (!same(story(6), meta.hf.header) && story(6) || !same(story(10), meta.hf.header) && story(10) || !same(story(8), meta.hf.footer) && story(8) || !same(story(11), meta.hf.footer) && story(11)) lose('колонтитулы чётных и первой страницы');
  }
  if (ccp.atn > 0) lose('примечания (комментарии)');
  if (ccp.txbx > 0 && boxesTaken < Math.floor((fcLcb(56)[1] - 4) / 26) - 1) lose('надписи (текст в рамках)');
  if (ccp.edn > 0) lose('концевые сноски (текст не перенесён)');
  const doc = schema.nodes.doc.create(null, mainBlocks.length ? mainBlocks : [schema.nodes.paragraph.create()]);
  return { doc, meta, lossy: [...loss].map(([k, n]) => (n > 1 ? `${k} (${n})` : k)) };
}
