// SPDX-License-Identifier: AGPL-3.0-or-later
// Определение формата по содержимому, а не по расширению (ADR-036).

import { findPart, scanZip } from './zipscan';

export type Format = 'docx' | 'odt' | 'doc' | 'rtf' | 'html' | 'md' | 'txt' | 'xlsx' | 'pptx' | 'ods' | 'odp' | 'xls' | 'ppt' | 'pdf' | 'zip' | 'empty' | 'binary';

export const FORMAT_NAMES: Record<Format, string> = {
  docx: 'документ Word (.docx)', odt: 'документ OpenDocument (.odt)', doc: 'документ Word 97–2003 (.doc)', rtf: 'документ RTF', html: 'страница HTML',
  md: 'текст Markdown', txt: 'простой текст', xlsx: 'книга Excel', pptx: 'презентация PowerPoint', ods: 'таблица OpenDocument', odp: 'презентация OpenDocument',
  xls: 'книга Excel 97–2003', ppt: 'презентация PowerPoint 97–2003', pdf: 'документ PDF', zip: 'архив', empty: 'пустой файл', binary: 'файл неизвестного формата',
};

const startsWith = (b: Uint8Array, sig: number[], at = 0) => sig.every((x, i) => b[at + i] === x);
const ascii = (b: Uint8Array, from: number, to: number) => { let s = ''; for (let i = from; i < Math.min(to, b.length); i++) s += String.fromCharCode(b[i]); return s; };

/** Есть ли в файле CFB поток с таким именем (имена каталога лежат в UTF-16LE). */
function hasStream(b: Uint8Array, name: string): boolean {
  const pat = new Uint8Array(name.length * 2);
  for (let i = 0; i < name.length; i++) pat[i * 2] = name.charCodeAt(i);
  outer: for (let i = 0; i + pat.length <= b.length; i++) {
    if (b[i] !== pat[0]) continue;
    for (let k = 1; k < pat.length; k++) if (b[i + k] !== pat[k]) continue outer;
    return true;
  }
  return false;
}

export function sniff(b: Uint8Array, fileName = ''): Format {
  if (!b.length) return 'empty';
  const ext = (/\.([a-z0-9]+)$/i.exec(fileName)?.[1] ?? '').toLowerCase();
  if (startsWith(b, [0x50, 0x4b])) {
    const parts = scanZip(b);
    const names = new Set(parts.map((p) => p.name.toLowerCase()));
    if (names.has('word/document.xml')) return 'docx';
    if (names.has('xl/workbook.xml')) return 'xlsx';
    if (names.has('ppt/presentation.xml')) return 'pptx';
    if (names.has('content.xml') || names.has('mimetype')) {
      const mt = names.has('mimetype') ? ascii(findPart(b, parts, 'mimetype') ?? new Uint8Array(), 0, 120) : '';
      if (/spreadsheet/.test(mt)) return 'ods';
      if (/presentation/.test(mt)) return 'odp';
      if (/text/.test(mt) || !mt) return 'odt';
    }
    // Архив обрезан до центрального каталога: узнаём по расширению.
    if (ext === 'docx' && (names.size === 0 || [...names].some((n) => n.startsWith('word/')))) return 'docx';
    if (ext === 'odt') return 'odt';
    return names.size ? 'zip' : ext === 'docx' ? 'docx' : 'zip';
  }
  if (startsWith(b, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    if (hasStream(b, 'WordDocument')) return 'doc';
    if (ext === 'doc' && !hasStream(b, 'Workbook')) return 'doc'; // у обрезанного файла каталог мог пропасть
    if (hasStream(b, 'Workbook')) return 'xls';
    if (hasStream(b, 'PowerPoint Document')) return 'ppt';
    return ext === 'doc' ? 'doc' : 'binary';
  }
  if (ascii(b, 0, 5) === '{\\rtf' || ascii(b, 0, 200).includes('{\\rtf')) return 'rtf';
  if (ascii(b, 0, 5) === '%PDF-') return 'pdf';
  // Текстовые форматы: нет нулевых байт (кроме UTF-16 с меткой порядка байтов).
  const head = b.subarray(0, Math.min(b.length, 4096));
  const utf16 = (head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff);
  if (!utf16 && head.includes(0)) return 'binary';
  const text = ascii(head, 0, 600).toLowerCase();
  if (/<!doctype html|<html[\s>]|<head[\s>]|<body[\s>]/.test(text) || ext === 'html' || ext === 'htm') return 'html';
  if (ext === 'md' || ext === 'markdown') return 'md';
  if (ext === 'txt') return 'txt';
  // Без расширения: похоже на Markdown, если есть его разметка в начале строк.
  if (/^(#{1,6} |[-*+] |\d+\. |> |```)/m.test(ascii(head, 0, 4000)) && /^#{1,6} /m.test(ascii(head, 0, 4000))) return 'md';
  return 'txt';
}
