// SPDX-License-Identifier: AGPL-3.0-or-later
// Устойчивое чтение zip: список частей по центральному каталогу, а если его нет (файл обрезан), по локальным заголовкам;
// извлечение части, в том числе обрезанной (берётся всё, что успело распаковаться). Нужно для «съедает всё, не падает» (ADR-035).

import { Inflate, strFromU8 } from 'fflate';

export interface ZipPart { name: string; method: number; start: number; csize: number; flags: number }

const u16 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const u32 = (b: Uint8Array, i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;

/** Список частей архива. Центральный каталог, иначе обход локальных заголовков; битые записи пропускаются. */
export function scanZip(b: Uint8Array): ZipPart[] {
  const parts: ZipPart[] = [];
  // Центральный каталог: ищем конец записи (EOCD) с конца файла.
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
    if (u32(b, i) !== 0x06054b50) continue;
    let p = u32(b, i + 16);
    const n = u16(b, i + 10);
    for (let k = 0; k < n && p + 46 <= b.length && u32(b, p) === 0x02014b50; k++) {
      const nameLen = u16(b, p + 28), extra = u16(b, p + 30), comment = u16(b, p + 32), local = u32(b, p + 42);
      const name = strFromU8(b.subarray(p + 46, p + 46 + nameLen));
      if (local + 30 <= b.length && u32(b, local) === 0x04034b50) {
        const start = local + 30 + u16(b, local + 26) + u16(b, local + 28);
        parts.push({ name, method: u16(b, p + 10), start, csize: u32(b, p + 20), flags: u16(b, p + 8) });
      }
      p += 46 + nameLen + extra + comment;
    }
    if (parts.length) return parts;
    break;
  }
  // Каталога нет или он испорчен: идём по локальным заголовкам.
  let p = 0;
  while (p + 30 <= b.length) {
    if (u32(b, p) !== 0x04034b50) {
      // Следующий заголовок: ищем подпись дальше (после части с дескриптором данных или мусора).
      let q = p + 1;
      while (q + 4 <= b.length && u32(b, q) !== 0x04034b50) q++;
      if (q + 4 > b.length) break;
      p = q;
      continue;
    }
    const flags = u16(b, p + 6), method = u16(b, p + 8), csize = u32(b, p + 18), nameLen = u16(b, p + 26), extra = u16(b, p + 28);
    const start = p + 30 + nameLen + extra;
    if (start > b.length) break;
    parts.push({ name: strFromU8(b.subarray(p + 30, p + 30 + nameLen)), method, start, csize, flags });
    p = flags & 8 || !csize ? start : start + csize;
  }
  return parts;
}

/** Содержимое части; у обрезанной или повреждённой части возвращает прочитанное начало. null — прочитать нечего. */
export function readPart(b: Uint8Array, part: ZipPart): Uint8Array | null {
  const raw = b.subarray(part.start, part.csize && !(part.flags & 8) ? Math.min(b.length, part.start + part.csize) : b.length);
  if (part.method === 0) return raw.length ? raw : null;
  if (part.method !== 8) return null;
  const chunks: Uint8Array[] = [];
  try {
    const inf = new Inflate((c) => { chunks.push(c); });
    inf.push(raw, true);
  } catch { /* обрезан или повреждён: остаётся то, что успело распаковаться */ }
  const len = chunks.reduce((a, c) => a + c.length, 0);
  if (!len) return null;
  const out = new Uint8Array(len);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

/** Найти часть по имени (без учёта регистра) и прочитать её. */
export function findPart(b: Uint8Array, parts: ZipPart[], name: string): Uint8Array | null {
  const p = parts.find((x) => x.name.toLowerCase() === name.toLowerCase());
  return p ? readPart(b, p) : null;
}
