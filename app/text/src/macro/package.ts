// SPDX-License-Identifier: AGPL-3.0-or-later
// Части макросов пакета Word: проект VBA и всё, на что он ссылается (vbaData, подписи проекта). Храним как есть
// и пишем обратно только в .docm; содержимое не меняем, поэтому подпись проекта остаётся действительной.
import { strFromU8, strToU8 } from 'fflate';

export interface MacroPart { name: string; type: string; data: string }
/** Лежит в DocMeta (JSON): так макросы переживают восстановление после сбоя. */
export interface MacroPackage { parts: MacroPart[]; /** word/_rels/vbaProject.bin.rels как есть. */ rels?: string }

const MAX_TOTAL = 32 * 1024 * 1024;
export const MAIN_DOCM = 'application/vnd.ms-word.document.macroEnabled.main+xml';
export const VBA_REL = 'http://schemas.microsoft.com/office/2006/relationships/vbaProject';
const TYPES: Record<string, string> = { 'vbaproject.bin': 'application/vnd.ms-office.vbaProject', 'vbadata.xml': 'application/vnd.ms-word.vbaData+xml' };

const toBase64 = (b: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
export const fromBase64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Только простое имя файла в word/: путь из чужого файла не должен увести часть в другое место пакета. */
const safeName = (s: string) => /^[A-Za-z0-9_.-]+\.(bin|xml)$/.test(s) && !s.includes('..') && !/^(document|styles|settings|numbering|comments|commentsExtended|footnotes|endnotes|header\d*|footer\d*)\.xml$/i.test(s);

/** null — проекта нет; 'large' — есть, но слишком велик, чтобы сохранить. */
export function readMacroPackage(files: Record<string, Uint8Array>): MacroPackage | 'large' | null {
  const find = (path: string) => Object.keys(files).find((n) => n.toLowerCase() === path.toLowerCase());
  if (!find('word/vbaProject.bin')) return null;
  const ctypes = files['[Content_Types].xml'] ? strFromU8(files['[Content_Types].xml']) : '';
  const declared = (name: string) => new RegExp(`<Override\\b[^>]*PartName="/word/${name.replace(/\./g, '\\.')}"[^>]*ContentType="([^"<>&]+)"`, 'i').exec(ctypes)?.[1];
  const relsPath = find('word/_rels/vbaProject.bin.rels');
  const rels = relsPath ? strFromU8(files[relsPath]) : undefined;
  const names = ['vbaProject.bin', ...[...(rels ?? '').matchAll(/Target="([^"]+)"/g)].map((m) => m[1])];
  const parts: MacroPart[] = [];
  let total = 0;
  for (const name of new Set(names)) {
    const path = safeName(name) ? find(`word/${name}`) : undefined;
    if (!path) continue;
    total += files[path].length;
    if (total > MAX_TOTAL) return 'large';
    parts.push({ name, type: declared(name) ?? TYPES[name.toLowerCase()] ?? 'application/octet-stream', data: toBase64(files[path]) });
  }
  return { parts, ...(rels ? { rels } : {}) };
}

/** Дописать части в пакет; возвращает строки Override для [Content_Types].xml. */
export function writeMacroPackage(pkg: MacroPackage, files: Record<string, unknown>): string {
  let overrides = '';
  for (const p of pkg.parts) {
    if (!safeName(p.name)) continue;
    files[`word/${p.name}`] = fromBase64(p.data);
    overrides += `<Override PartName="/word/${p.name}" ContentType="${p.type.replace(/["<>&]/g, '')}"/>`;
  }
  if (pkg.rels) files['word/_rels/vbaProject.bin.rels'] = strToU8(pkg.rels);
  return overrides;
}
