// SPDX-License-Identifier: AGPL-3.0-or-later
// Макросы из .docm/.dotm: word/vbaProject.bin — составной файл (MS-CFB), внутри сжатые тексты модулей (MS-OVBA).
// Только чтение. Файл недоверенный: размеры и число модулей ограничены, при ошибке модули не выдумываются.
import { unzipSync } from 'fflate';
import { visibleSource } from '../../../shared/src/vba/attributes';
import { readCfb } from '../../../shared/src/cfb';
import { fromBase64, type MacroPackage } from './package';

export interface VbaModule { name: string; code: string }

const MAX_BIN = 32 * 1024 * 1024, MAX_MODULE = 8 * 1024 * 1024, MAX_MODULES = 200;

const u16 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const u32 = (b: Uint8Array, i: number) => (u16(b, i) | (u16(b, i + 2) << 16)) >>> 0;

/** Распаковка MS-OVBA 2.4.1 (CompressedContainer). */
export function decompress(src: Uint8Array): Uint8Array {
  if (src[0] !== 1) throw new Error('не сжатый поток VBA');
  const out: number[] = [];
  for (let i = 1; i + 2 <= src.length;) {
    const header = u16(src, i);
    const end = Math.min(src.length, i + (header & 0x0fff) + 3);
    i += 2;
    const start = out.length;
    if (!(header & 0x8000)) {
      for (; i < end; i++) out.push(src[i]);
    } else {
      while (i < end) {
        const flags = src[i++];
        for (let bit = 0; bit < 8 && i < end; bit++) {
          if (!(flags & (1 << bit))) { out.push(src[i++]); continue; }
          const token = u16(src, i);
          i += 2;
          let bits = 4;
          while (1 << bits < out.length - start) bits++;
          const length = (token & (0xffff >> bits)) + 3;
          const from = out.length - ((token >> (16 - bits)) + 1);
          if (from < start) throw new Error('повреждённый поток VBA');
          for (let k = 0; k < length; k++) out.push(out[from + k]);
        }
        if (out.length > MAX_MODULE) throw new Error('модуль VBA слишком велик');
      }
    }
    i = end;
  }
  return new Uint8Array(out);
}

/** Модули проекта по порядку из потока VBA/dir. */
export function readVbaProject(bin: Uint8Array): VbaModule[] {
  const { all } = readCfb(bin);
  const streams = new Map([...all].map(([path, bytes]) => [path.toLowerCase(), bytes]));
  const dirRaw = streams.get('vba/dir');
  if (!dirRaw) throw new Error('в проекте VBA нет списка модулей');
  const dir = decompress(dirRaw);
  let decoder = new TextDecoder('windows-1251');
  const modules: VbaModule[] = [];
  let name = '', stream = '', offset = 0;
  for (let i = 0; i + 6 <= dir.length && modules.length < MAX_MODULES;) {
    const id = u16(dir, i);
    // PROJECTVERSION объявляет 4 байта, а занимает 6.
    const size = id === 0x0009 ? 6 : u32(dir, i + 2);
    const data = dir.subarray(i + 6, i + 6 + size);
    i += 6 + size;
    if (id === 0x0003) {
      const cp = u16(data, 0);
      try { decoder = new TextDecoder(cp === 65001 ? 'utf-8' : `windows-${cp}`); } catch { /* остаётся 1251 */ }
    } else if (id === 0x0019) { name = decoder.decode(data); stream = name; offset = 0; }
    else if (id === 0x001a) stream = decoder.decode(data);
    else if (id === 0x0031) offset = u32(data, 0);
    else if (id === 0x002b && name) {
      const raw = streams.get(`vba/${stream}`.toLowerCase());
      if (!raw || offset >= raw.length) throw new Error(`не найден текст модуля «${name}»`);
      modules.push({ name, code: visibleSource(decoder.decode(decompress(raw.subarray(offset))).replace(/\r\n/g, '\n')) });
      name = '';
    }
  }
  return modules;
}

/** Проект VBA из пакета Word: null — макросов нет; модули пустые и error — есть, но не читаются. */
export function docxMacros(bytes: Uint8Array): { modules: VbaModule[]; error?: string } | null {
  let bin: Uint8Array | undefined, tooBig = false;
  try {
    bin = unzipSync(bytes, {
      filter: (f) => {
        if (f.name.toLowerCase() !== 'word/vbaproject.bin') return false;
        tooBig = f.originalSize > MAX_BIN;
        return !tooBig;
      },
    })['word/vbaProject.bin'];
  } catch { return null; }
  if (tooBig) return { modules: [], error: 'проект слишком велик' };
  if (!bin) return null;
  try { return { modules: readVbaProject(bin) }; } catch (e) { return { modules: [], error: e instanceof Error ? e.message : String(e) }; }
}

/** Модули из сохранённых в документе частей; нечитаемый проект — пусто (части всё равно сохраняются). */
export function projectModules(pkg: MacroPackage | undefined): VbaModule[] {
  const bin = pkg?.parts.find((p) => p.name.toLowerCase() === 'vbaproject.bin');
  if (!bin) return [];
  try { return readVbaProject(fromBase64(bin.data)); } catch { return []; }
}
