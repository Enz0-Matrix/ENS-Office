// SPDX-License-Identifier: AGPL-3.0-or-later
// Чтение составного файла (CFB, «OLE»): контейнер старых .doc, .xls, .ppt. Только чтение потоков верхнего уровня.
// Устойчиво к обрезанным и повреждённым файлам: недостающие сектора дают короткие потоки, а не исключение (ADR-036).

const u16 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const u32 = (b: Uint8Array, i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;

const FREE = 0xffffffff, END = 0xfffffffe;

export interface Cfb { streams: Map<string, Uint8Array>; /** Все потоки по полным путям, «VBA/dir». */ all: Map<string, Uint8Array> }

export function readCfb(b: Uint8Array): Cfb {
  const sig = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  if (b.length < 512 || !sig.every((x, i) => b[i] === x)) throw new Error('это не составной файл (нет сигнатуры CFB)');
  const sectorSize = 1 << u16(b, 30), miniSize = 1 << u16(b, 32);
  if (sectorSize !== 512 && sectorSize !== 4096) throw new Error('неизвестный размер сектора');
  const firstDir = u32(b, 48), cutoff = u32(b, 56) || 4096, firstMiniFat = u32(b, 60), firstDifat = u32(b, 68), numDifat = u32(b, 72);
  const sector = (i: number): Uint8Array => { const o = (i + 1) * sectorSize; return o < b.length ? b.subarray(o, Math.min(b.length, o + sectorSize)) : new Uint8Array(0); };
  // FAT: сектора перечислены в DIFAT (109 записей в заголовке, дальше цепочка секторов DIFAT).
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) { const s = u32(b, 76 + i * 4); if (s !== FREE && s !== END) fatSectors.push(s); }
  let d = firstDifat;
  for (let k = 0; k < numDifat && d !== END && d !== FREE && k < 4096; k++) {
    const sec = sector(d);
    const per = sectorSize / 4 - 1;
    for (let i = 0; i < per && (i + 1) * 4 <= sec.length; i++) { const s = u32(sec, i * 4); if (s !== FREE && s !== END) fatSectors.push(s); }
    d = sec.length >= sectorSize ? u32(sec, sectorSize - 4) : END;
  }
  const fat: number[] = [];
  for (const s of fatSectors) { const sec = sector(s); for (let i = 0; i + 4 <= sec.length; i += 4) fat.push(u32(sec, i)); }
  const chain = (start: number): number[] => {
    const out: number[] = [];
    const seen = new Set<number>();
    for (let s = start; s !== END && s !== FREE && s < fat.length && !seen.has(s) && out.length < 1 << 22; s = fat[s]) { seen.add(s); out.push(s); }
    return out;
  };
  const readChain = (start: number, size: number): Uint8Array => {
    const secs = chain(start);
    const out = new Uint8Array(Math.min(size, secs.length * sectorSize));
    let o = 0;
    for (const s of secs) { const sec = sector(s); const n = Math.min(sec.length, out.length - o); if (n <= 0) break; out.set(sec.subarray(0, n), o); o += n; }
    return o < out.length ? out.subarray(0, o) : out;
  };
  // Каталог.
  const dirBytes = readChain(firstDir, chain(firstDir).length * sectorSize);
  interface Ent { name: string; type: number; left: number; right: number; child: number; start: number; size: number }
  const ents: Ent[] = [];
  for (let o = 0; o + 128 <= dirBytes.length; o += 128) {
    const nl = Math.max(0, Math.min(64, u16(dirBytes, o + 64)) - 2);
    let name = '';
    for (let i = 0; i < nl; i += 2) name += String.fromCharCode(u16(dirBytes, o + i));
    ents.push({ name, type: dirBytes[o + 66], left: u32(dirBytes, o + 68), right: u32(dirBytes, o + 72), child: u32(dirBytes, o + 76), start: u32(dirBytes, o + 116), size: u32(dirBytes, o + 120) });
  }
  const root = ents[0];
  if (!root) throw new Error('пустой каталог составного файла');
  // Мини-поток: хранится в корневой записи.
  const miniStream = readChain(root.start, root.size);
  const miniFat: number[] = [];
  for (const s of chain(firstMiniFat)) { const sec = sector(s); for (let i = 0; i + 4 <= sec.length; i += 4) miniFat.push(u32(sec, i)); }
  const readMini = (start: number, size: number): Uint8Array => {
    const out = new Uint8Array(size);
    let o = 0;
    const seen = new Set<number>();
    for (let s = start; s !== END && s !== FREE && s < miniFat.length && !seen.has(s) && o < size; s = miniFat[s]) {
      seen.add(s);
      const from = s * miniSize;
      if (from >= miniStream.length) break;
      const part = miniStream.subarray(from, Math.min(miniStream.length, from + miniSize));
      const n = Math.min(part.length, size - o);
      out.set(part.subarray(0, n), o);
      o += n;
    }
    return o < size ? out.subarray(0, o) : out;
  };
  const streams = new Map<string, Uint8Array>(), all = new Map<string, Uint8Array>();
  // Дети каталога — двоичное дерево; вложенные каталоги разбираем с путём (проект VBA).
  const seen = new Set<number>();
  const walk = (i: number, path: string, depth: number): void => {
    if (i === FREE || i >= ents.length || depth > 4096 || seen.has(i)) return;
    seen.add(i);
    const e = ents[i];
    walk(e.left, path, depth + 1);
    if (e.type === 2) {
      const bytes = e.size < cutoff ? readMini(e.start, e.size) : readChain(e.start, e.size);
      all.set(path + e.name, bytes);
      if (!path) streams.set(e.name, bytes);
    } else if (e.type === 1) walk(e.child, `${path}${e.name}/`, depth + 1);
    walk(e.right, path, depth + 1);
  };
  walk(root.child, '', 0);
  return { streams, all };
}
