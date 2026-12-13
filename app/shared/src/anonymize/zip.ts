// SPDX-License-Identifier: AGPL-3.0-or-later
// Чтение zip (xlsx и другие контейнеры) без зависимостей: метод 0 (без сжатия) и 8 (deflate через DecompressionStream, Chromium 80+).
// Нужен для «Вернуть исходные данные»: файл соответствия мог быть пересохранён в Excel или Р7-Офис (там deflate).

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const dec = new TextDecoder('utf-8');

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw');
  const copy = new Uint8Array(data.length);
  copy.set(data);
  const stream = new Blob([copy]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Файлы архива: имя → содержимое. Бросает ошибку, если это не zip или метод сжатия не поддержан. */
export async function readZip(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
    if (u32(bytes, i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new Error('Это не файл xlsx (не найден каталог архива).');
  const count = u16(bytes, end + 10);
  let p = u32(bytes, end + 16);
  const out = new Map<string, Uint8Array>();
  for (let n = 0; n < count; n++) {
    if (u32(bytes, p) !== 0x02014b50) throw new Error('Повреждён каталог архива.');
    const method = u16(bytes, p + 10);
    const csize = u32(bytes, p + 20);
    const nameLen = u16(bytes, p + 28), extraLen = u16(bytes, p + 30), commentLen = u16(bytes, p + 32);
    const local = u32(bytes, p + 42);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    const dataStart = local + 30 + u16(bytes, local + 26) + u16(bytes, local + 28);
    const raw = bytes.subarray(dataStart, dataStart + csize);
    if (method === 0) out.set(name, raw);
    else if (method === 8) out.set(name, await inflateRaw(raw));
    else throw new Error(`Метод сжатия ${method} в архиве не поддерживается.`);
  }
  return out;
}

/** Текст файла из архива (UTF-8) или null. */
export function zipText(files: Map<string, Uint8Array>, name: string): string | null {
  const f = files.get(name);
  return f ? dec.decode(f) : null;
}
