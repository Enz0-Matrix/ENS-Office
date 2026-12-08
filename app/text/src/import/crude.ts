// SPDX-License-Identifier: AGPL-3.0-or-later
// Запасной путь открытия (ADR-035): когда полный разбор невозможен, достаём хотя бы текст. Для docx и odt это спасение
// повреждённого архива, для rtf и doc временный грубый разбор до собственных разборов (шаги 2–4 плана).

import { strFromU8 } from 'fflate';
import { schema } from '../schema';
import type { Node as PMNode } from 'prosemirror-model';
import { findPart, scanZip } from './zipscan';

const unent = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_m, n: string) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&');

export interface Para { text: string; level?: number }

export function parasToDoc(paras: Para[]): PMNode {
  const blocks = paras.map((p) => {
    const t = p.text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
    const content = t ? schema.text(t) : undefined;
    return p.level ? schema.nodes.heading.create({ level: Math.min(6, p.level) }, content) : schema.nodes.paragraph.create(null, content);
  });
  return schema.nodes.doc.create(null, blocks.length ? blocks : [schema.nodes.paragraph.create()]);
}

/** Абзацы из текста word/document.xml: регулярными выражениями, терпит обрыв и неверную разметку. */
export function docxXmlParas(xml: string): Para[] {
  const out: Para[] = [];
  const chunks = xml.split(/<\/w:p>/);
  // Последний кусок после обрыва может содержать начатый абзац: берём и его.
  for (const c of chunks) {
    const start = c.lastIndexOf('<w:p>') >= 0 ? c.lastIndexOf('<w:p>') : c.lastIndexOf('<w:p ');
    const body = start >= 0 ? c.slice(start) : c;
    if (!/<w:t[\s>]|<w:tab|<w:br|<w:p[\s>]/.test(body)) continue;
    const lvl = /<w:pStyle w:val="(?:Heading|heading|Заголовок)\s?(\d)"/.exec(body);
    let text = '';
    const re = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>|<w:cr\s*\/>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(body))) text += m[1] !== undefined ? unent(m[1]) : m[0].startsWith('<w:tab') ? '\t' : ' ';
    out.push({ text, level: lvl ? Number(lvl[1]) : undefined });
  }
  return out;
}

/** Спасение docx из повреждённого архива: текст из word/document.xml. null — части нет или она пуста. */
export function salvageDocx(b: Uint8Array): Para[] | null {
  const parts = scanZip(b);
  const xml = findPart(b, parts, 'word/document.xml');
  if (!xml?.length) return null;
  const paras = docxXmlParas(strFromU8(xml));
  return paras.some((p) => p.text.trim()) ? paras : null;
}

/** Текст odt: абзацы и заголовки из content.xml (в том числе из обрезанного архива). */
export function salvageOdt(b: Uint8Array): Para[] | null {
  const xml = findPart(b, scanZip(b), 'content.xml');
  if (!xml?.length) return null;
  const s = strFromU8(xml);
  const out: Para[] = [];
  const re = /<text:(p|h)(\s[^>]*)?>([\s\S]*?)(?:<\/text:\1>|$)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const lvl = m[1] === 'h' ? Number(/text:outline-level="(\d+)"/.exec(m[2] ?? '')?.[1] ?? 1) : undefined;
    const t = unent(m[3].replace(/<text:tab\s*\/>/g, '\t').replace(/<text:line-break\s*\/>/g, ' ').replace(/<text:s(?:\s+text:c="(\d+)")?\s*\/>/g, (_x, c: string) => ' '.repeat(Number(c ?? 1))).replace(/<[^>]+>/g, ''));
    out.push({ text: t, level: lvl });
  }
  return out.some((p) => p.text.trim()) ? out : null;
}

/** Грубый текст из RTF: пропуск служебных групп, \\par, \\tab, \\'hh (cp1251), \\uN. Временный путь до собственного разбора RTF. */
export function crudeRtf(b: Uint8Array): Para[] {
  const cp = new TextDecoder('windows-1251');
  // Настоящий RTF состоит из ASCII и \'hh; «грязные» файлы бывают с символами прямо в UTF-8 (тогда читаем как UTF-8) или в 8-битной кодировке.
  let src: string;
  try { src = new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { src = cp.decode(b); }
  const skip = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'header', 'footer', 'headerl', 'headerr', 'footerl', 'footerr', 'listtable', 'listoverridetable', 'generator', 'themedata', 'colorschememapping', 'datastore', 'latentstyles', 'fldinst', 'bkmkstart', 'bkmkend']);
  let out = '';
  let depth = 0;
  const skipAt: number[] = [];
  let i = 0;
  let uc = 1;
  while (i < src.length) {
    const c = src[i];
    if (c === '{') { depth++; i++; continue; }
    if (c === '}') { depth--; while (skipAt.length && skipAt[skipAt.length - 1] > depth) skipAt.pop(); i++; continue; }
    if (c === '\\') {
      const n = src[i + 1];
      if (n === '\\' || n === '{' || n === '}') { if (!skipAt.length) out += n; i += 2; continue; }
      if (n === '*') { skipAt.push(depth); i += 2; continue; }
      if (n === "'") { const h = parseInt(src.slice(i + 2, i + 4), 16); if (!skipAt.length && !Number.isNaN(h)) out += cp.decode(Uint8Array.of(h)); i += 4; continue; }
      const m = /^\\([a-z]+)(-?\d+)? ?/i.exec(src.slice(i, i + 40));
      if (!m) { i++; continue; }
      const w = m[1], p = m[2];
      if (skip.has(w)) skipAt.push(depth);
      else if (!skipAt.length) {
        if (w === 'par' || w === 'sect' || w === 'page' || w === 'row') out += '\n';
        else if (w === 'tab' || w === 'cell') out += '\t';
        else if (w === 'line') out += '\n';
        else if (w === 'uc' && p) uc = Number(p);
        else if (w === 'u' && p) { const code = Number(p); out += String.fromCodePoint(code < 0 ? code + 65536 : code); i += m[0].length; let k = uc; while (k-- > 0 && src[i] && src[i] !== '\\' && src[i] !== '{' && src[i] !== '}') i++; continue; }
        else if (w === 'emdash') out += '—';
        else if (w === 'endash') out += '–';
        else if (w === 'bullet') out += '•';
      }
      i += m[0].length;
      continue;
    }
    if (c === '\r' || c === '\n') { i++; continue; }
    if (!skipAt.length) out += c;
    i++;
  }
  return out.split('\n').map((t) => ({ text: t.replace(/\t+$/, '') }));
}

/** Грубый текст из .doc: читаемые отрезки (UTF-16 и 8-битные cp1251) по всему файлу. Временный путь до собственного разбора DOC. */
export function crudeDoc(b: Uint8Array): Para[] {
  const runs: string[] = [];
  // UTF-16LE: пары «символ, 0 или 0x04» (кириллица U+04xx), не короче 6 знаков подряд.
  let cur = '';
  for (let i = 0; i + 1 < b.length; i += 2) {
    const code = b[i] | (b[i + 1] << 8);
    const ok = (code >= 0x20 && code < 0x7f) || (code >= 0x400 && code < 0x460) || code === 0x0d || code === 0x09 || code === 0x2014 || code === 0x2013 || code === 0xab || code === 0xbb || code === 0xa0;
    if (ok) cur += String.fromCharCode(code);
    else { if (cur.length >= 6) runs.push(cur); cur = ''; }
  }
  if (cur.length >= 6) runs.push(cur);
  const wide = runs.join('\r');
  // 8-битный текст (Word хранит «сжатый» текст так): отрезки печатных байтов cp1251 с буквами, не короче 12 знаков.
  const dec = new TextDecoder('windows-1251');
  const narrow: string[] = [];
  let start = -1;
  for (let i = 0; i <= b.length; i++) {
    const x = i < b.length ? b[i] : 0;
    const ok = (x >= 0x20 && x < 0x7f) || x >= 0xc0 || x === 0x0d || x === 0x09 || x === 0xa0 || x === 0xab || x === 0xbb || x === 0x97 || x === 0x96;
    if (ok && start < 0) start = i;
    else if (!ok && start >= 0) { if (i - start >= 12) { const t = dec.decode(b.subarray(start, i)); if (/[А-Яа-яA-Za-z]{3}/.test(t)) narrow.push(t); } start = -1; }
  }
  const text = wide.length >= narrow.join('').length * 0.5 ? wide : narrow.join('\r');
  return text.split(/\r/).map((t) => ({ text: t.trim() })).filter((p, i, a) => p.text || (i > 0 && a[i - 1].text));
}
