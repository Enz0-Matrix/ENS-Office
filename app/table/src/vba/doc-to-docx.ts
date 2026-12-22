// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039, документы из макроса: старый шаблон `.doc` (Word 97–2003) читается напрямую и превращается
// в `.docx`. Переносятся абзацы, табуляции, выравнивание, отступы, жирный, курсив, подчёркивание и
// размер шрифта из прямого оформления. Стили, таблицы, колонтитулы и картинки не переносятся.
// Разбор по открытой спецификации [MS-DOC]; файл недоверенный: все границы проверяются.

import { strToU8, zipSync } from 'fflate';

export const isDoc = (b: Uint8Array): boolean => b.length > 8 && b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0;

const END = 0xfffffffe;
const MAX_STREAM = 32 * 1024 * 1024;
const fail = (): never => { throw new Error('документ .doc повреждён или не поддерживается'); };

const u16 = (b: Uint8Array, at: number): number => (at + 2 <= b.length && at >= 0 ? b[at] | (b[at + 1] << 8) : fail());
const u32 = (b: Uint8Array, at: number): number => (u16(b, at) | (u16(b, at + 2) << 16)) >>> 0;

/** Потоки составного файла (MS-CFB) по имени. */
export function cfbStreams(data: Uint8Array): (name: string) => Uint8Array | undefined {
  const sector = 1 << u16(data, 0x1e);
  if (sector !== 512 && sector !== 4096) fail();
  const at = (id: number) => data.subarray((id + 1) * sector, (id + 2) * sector);
  const count = data.length / sector;
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) { const s = u32(data, 0x4c + 4 * i); if (s < END) fatSectors.push(s); }
  let difat = u32(data, 0x44);
  for (let guard = 0; difat < END && guard < count; guard++) {
    const s = at(difat);
    for (let i = 0; i < sector / 4 - 1; i++) { const v = u32(s, 4 * i); if (v < END) fatSectors.push(v); }
    difat = u32(s, sector - 4);
  }
  const fat: number[] = [];
  for (const id of fatSectors.slice(0, count)) { const s = at(id); for (let i = 0; i + 4 <= s.length; i += 4) fat.push(u32(s, i)); }
  const chain = (start: number, table: number[], piece: (id: number) => Uint8Array, size: number): Uint8Array => {
    if (size > MAX_STREAM) fail();
    const out = new Uint8Array(size);
    let id = start;
    for (let done = 0; done < size;) {
      if (id >= END || id >= table.length) fail();
      const part = piece(id);
      if (!part.length) fail();
      out.set(part.subarray(0, size - done), done);
      done += part.length;
      id = table[id];
    }
    return out;
  };
  const directory: Uint8Array[] = [];
  for (let id = u32(data, 0x30), guard = 0; id < END && guard < count; id = fat[id], guard++) {
    const s = at(id);
    for (let i = 0; i + 128 <= s.length; i += 128) directory.push(s.subarray(i, i + 128));
  }
  const root = directory[0] ?? fail();
  const mini = chain(u32(root, 116), fat, at, u32(root, 120));
  const miniFat: number[] = [];
  for (let id = u32(data, 0x3c), guard = 0; id < END && guard < count; id = fat[id], guard++) { const s = at(id); for (let i = 0; i + 4 <= s.length; i += 4) miniFat.push(u32(s, i)); }
  return (name) => {
    const entry = directory.find((e) => e[66] === 2 && new TextDecoder('utf-16le').decode(e.subarray(0, Math.max(0, u16(e, 64) - 2))) === name);
    if (!entry) return undefined;
    const size = u32(entry, 120);
    return size < u32(data, 0x38) ? chain(u32(entry, 116), miniFat, (id) => mini.subarray(id * 64, (id + 1) * 64), size) : chain(u32(entry, 116), fat, at, size);
  };
}

interface Props { align?: string; left?: number; right?: number; first?: number; rowEnd?: boolean; before?: number; after?: number; tabs?: [number, string][]; bold?: boolean; italic?: boolean; underline?: boolean; size?: number }

/** Список свойств (grpprl): берём только известные. */
function sprms(b: Uint8Array, from: number, to: number, out: Props): void {
  for (let p = from; p + 2 <= to;) {
    const code = u16(b, p);
    p += 2;
    const spra = code >> 13;
    let size = [1, 1, 2, 4, 2, 2, 0, 3][spra];
    if (spra === 6) size = code === 0xd608 ? u16(b, p) + 1 : b[p] + 1;
    if (p + size > to) break;
    const byte = b[p];
    const signed = size >= 2 ? (u16(b, p) << 16) >> 16 : 0;
    switch (code) {
      case 0x2403: case 0x2461: out.align = ['', 'center', 'right', 'both'][byte] ?? ''; break;
      case 0x840f: case 0x845e: out.left = signed; break;
      case 0x840e: case 0x845d: out.right = signed; break;
      case 0x8411: case 0x8460: out.first = signed; break;
      case 0xa413: out.before = u16(b, p); break;
      case 0xa414: out.after = u16(b, p); break;
      // Позиции табуляции: удаляемые, затем добавляемые с выравниванием.
      case 0xc60d: case 0xc615: {
        let q = p + 1;
        q += 1 + (b[q] ?? 0) * (code === 0xc615 ? 4 : 2);
        const added = b[q] ?? 0;
        q += 1;
        if (q + added * 3 <= p + size) out.tabs = Array.from({ length: added }, (_, i) => [(u16(b, q + 2 * i) << 16) >> 16, ['left', 'center', 'right', 'decimal'][b[q + 2 * added + i] & 7] ?? 'left']);
        break;
      }
      case 0x2417: out.rowEnd = byte === 1; break;
      case 0x0835: out.bold = byte === 1 || byte === 129; break;
      case 0x0836: out.italic = byte === 1 || byte === 129; break;
      case 0x2a3e: out.underline = byte !== 0; break;
      case 0x4a43: out.size = u16(b, p); break;
      default: break;
    }
    p += size;
  }
}

interface Run { from: number; to: number; page: Uint8Array; start: number; end: number }

/** Страницы свойств (FKP): отрезки файла и их grpprl. */
function formatted(main: Uint8Array, table: Uint8Array, fc: number, lcb: number, paragraphs: boolean): Run[] {
  const out: Run[] = [];
  const n = Math.floor((lcb - 4) / 8);
  for (let i = 0; i < n && i < 100_000; i++) {
    const pn = u32(table, fc + 4 * (n + 1) + 4 * i) & 0x3fffff;
    const page = main.subarray(pn * 512, pn * 512 + 512);
    if (page.length < 512) continue;
    const crun = page[511];
    for (let k = 0; k < crun; k++) {
      const offset = 2 * page[4 * (crun + 1) + k * (paragraphs ? 13 : 1)];
      let start = 0;
      let end = 0;
      if (offset) {
        if (paragraphs) {
          let size = 2 * page[offset] - 1;
          start = offset + 1;
          if (!page[offset]) { size = 2 * page[offset + 1]; start = offset + 2; }
          end = Math.min(511, start + size);
          start += 2; // номер стиля
        } else { start = offset + 1; end = Math.min(511, start + page[offset]); }
      }
      out.push({ from: u32(page, 4 * k), to: u32(page, 4 * (k + 1)), page, start, end });
    }
  }
  return out.sort((a, b) => a.from - b.from);
}

function lookup(runs: Run[], fc: number): Props {
  let lo = 0;
  let hi = runs.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (fc < runs[mid].from) hi = mid - 1;
    else if (fc >= runs[mid].to) lo = mid + 1;
    else { const out: Props = {}; if (runs[mid].start) sprms(runs[mid].page, runs[mid].start, runs[mid].end, out); return out; }
  }
  return {};
}

export interface DocParagraph { props: Props; runs: { text: string; props: Props }[] }

/** Абзацы основного текста. Поля (дата, номер) остаются своим показанным значением. */
export function readDoc(data: Uint8Array): DocParagraph[] {
  const stream = cfbStreams(data);
  const main = stream('WordDocument') ?? fail();
  if (u16(main, 0) !== 0xa5ec) fail();
  const flags = u16(main, 0x0a);
  if (flags & 0x0100) throw new Error('документ .doc защищён паролем');
  const table = stream(flags & 0x0200 ? '1Table' : '0Table') ?? fail();
  const length = u32(main, 0x4c);
  const chpx = formatted(main, table, u32(main, 0xfa), u32(main, 0xfe), false);
  const papx = formatted(main, table, u32(main, 0x102), u32(main, 0x106), true);
  let clx = u32(main, 0x1a2);
  const clxEnd = clx + u32(main, 0x1a6);
  while (clx < clxEnd && table[clx] === 1) clx += 3 + u16(table, clx + 1);
  if (table[clx] !== 2) fail();
  const lcb = u32(table, clx + 1);
  const plc = clx + 5;
  const pieces = Math.floor((lcb - 4) / 12);

  const out: DocParagraph[] = [];
  let runs: DocParagraph['runs'] = [];
  let text = '';
  let key = '';
  let props: Props = {};
  let field = 0; // внутри поля до разделителя лежит его код, а не текст
  const flush = () => { if (text) runs.push({ text, props }); text = ''; };
  for (let i = 0; i < pieces; i++) {
    const from = u32(table, plc + 4 * i);
    const to = Math.min(u32(table, plc + 4 * (i + 1)), length);
    const fc = u32(table, plc + 4 * (pieces + 1) + 8 * i + 2);
    const narrow = !!(fc & 0x40000000);
    const offset = narrow ? (fc & 0x3fffffff) / 2 : fc;
    if (to - from > 2_000_000) fail();
    for (let cp = from; cp < to; cp++) {
      const at = offset + (cp - from) * (narrow ? 1 : 2);
      const code = narrow ? main[at] : u16(main, at);
      if (code === 0x13) { field++; continue; }
      if (code === 0x14 || code === 0x15) { field = Math.max(0, field - 1); continue; }
      if (field) continue;
      if (code === 13 || code === 7 || code === 12) {
        const paragraph = lookup(papx, at);
        flush();
        // Знак конца строки таблицы абзацем не считается.
        if (!paragraph.rowEnd) out.push({ props: paragraph, runs });
        runs = [];
        continue;
      }
      if (code < 32 && code !== 9 && code !== 11) continue;
      const own = lookup(chpx, at);
      const now = JSON.stringify(own);
      if (now !== key) { flush(); key = now; }
      props = own;
      text += String.fromCharCode(code);
    }
  }
  flush();
  if (runs.length) out.push({ props: {}, runs });
  return out;
}

const escape = (s: string): string => s.replace(/[&<>]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'));

function runXml(text: string, p: Props): string {
  const rPr = `${p.bold ? '<w:b/>' : ''}${p.italic ? '<w:i/>' : ''}${p.underline ? '<w:u w:val="single"/>' : ''}${p.size ? `<w:sz w:val="${p.size}"/>` : ''}`;
  const body = text.split(/(\t|\u000b)/).map((part) => (part === '\t' ? '<w:tab/>' : part === '\u000b' ? '<w:br/>' : part ? `<w:t xml:space="preserve">${escape(part)}</w:t>` : '')).join('');
  return `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}${body}</w:r>`;
}

function paragraphXml(p: DocParagraph): string {
  const { align, left, right, first } = p.props;
  const indent = [left ? `w:left="${left}"` : '', right ? `w:right="${right}"` : '', first ? (first > 0 ? `w:firstLine="${first}"` : `w:hanging="${-first}"`) : ''].filter(Boolean).join(' ');
  const { before, after, tabs } = p.props;
  const stops = tabs?.length ? `<w:tabs>${tabs.map(([pos, kind]) => `<w:tab w:val="${kind}" w:pos="${pos}"/>`).join('')}</w:tabs>` : '';
  const spacing = before || after ? `<w:spacing w:before="${before ?? 0}" w:after="${after ?? 0}"/>` : '';
  const pPr = `${stops}${spacing}${indent ? `<w:ind ${indent}/>` : ''}${align ? `<w:jc w:val="${align}"/>` : ''}`;
  return `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${p.runs.map((r) => runXml(r.text, r.props)).join('')}</w:p>`;
}

const NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

export function docToDocx(data: Uint8Array): Uint8Array {
  const body = readDoc(data).map(paragraphXml).join('');
  const files: Record<string, string> = {
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>',
    '_rels/.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/_rels/document.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    'word/styles.xml': `<w:styles xmlns:w="${NS}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/><w:sz w:val="24"/><w:lang w:val="ru-RU"/></w:rPr></w:rPrDefault></w:docDefaults></w:styles>`,
    'word/document.xml': `<w:document xmlns:w="${NS}"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="850" w:bottom="1134" w:left="1701"/></w:sectPr></w:body></w:document>`,
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, xml]) => [name, strToU8(name === '[Content_Types].xml' || name.startsWith('_rels') || name.startsWith('word') ? head + xml : xml)])));
}
