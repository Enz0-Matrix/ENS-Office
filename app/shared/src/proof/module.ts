// SPDX-License-Identifier: AGPL-3.0-or-later
// Модуль «Запятые»: отдельный файл (модель и движок ONNX Runtime Web), не входит в программу.
// Подключается один раз и хранится в хранилище программы. Внутри есть исполняемый код, поэтому принимаем
// только файл с известной контрольной суммой: подменённый или повреждённый не запустится.
// Формат: gzip от [«ENSM1», длина заголовка (4 байта), заголовок JSON, части подряд]. Сборка: tools/build-commas-module.py.

/** SHA-256 файлов модуля, с которыми эта версия программы работает. */
export const TRUSTED: string[] = [
  // ens-commas-1.ensmod
  '0b78ae2efbfae63a36ce4db0e232ebee8bbaa2f94d79838c9fe9d43115ecc865',
];

export interface ModuleHeader {
  name: string;
  labels: number[];
  parts: { name: string; size: number }[];
}

export function unpack(bytes: Uint8Array): { header: ModuleHeader; parts: Record<string, Uint8Array> } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (new TextDecoder().decode(bytes.subarray(0, 5)) !== 'ENSM1') throw new Error('Это не модуль ENS-Office');
  const length = view.getUint32(5, true);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(9, 9 + length))) as ModuleHeader;
  let at = 9 + length;
  const parts: Record<string, Uint8Array> = {};
  for (const p of header.parts) {
    parts[p.name] = bytes.subarray(at, at + p.size);
    at += p.size;
  }
  if (at !== bytes.length) throw new Error('Файл модуля повреждён');
  return { header, parts };
}

export async function sha256(bytes: BufferSource): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const DB = 'ens.proof';
const STORE = 'modules';

function db<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const t = open.result.transaction(STORE, mode);
      const r = run(t.objectStore(STORE));
      t.oncomplete = () => { open.result.close(); resolve(r.result); };
      t.onabort = () => { open.result.close(); reject(t.error); };
    };
  });
}

/** Подключить файл модуля. Бросает ошибку с понятным текстом, если файл не тот. */
export async function installModule(file: Blob, trusted: string[] = TRUSTED): Promise<void> {
  const bytes = await file.arrayBuffer();
  if (!trusted.includes(await sha256(bytes))) throw new Error('Файл не подходит: это не модуль «Запятые» для этой версии программы или он повреждён.');
  await db('readwrite', (s) => s.put(new Blob([bytes]), 'commas'));
}

/** Подключённый модуль, если он есть и подходит этой версии. */
export async function storedModule(trusted: string[] = TRUSTED): Promise<ArrayBuffer | null> {
  try {
    const blob = await db<Blob | undefined>('readonly', (s) => s.get('commas'));
    const bytes = await blob?.arrayBuffer();
    return bytes && trusted.includes(await sha256(bytes)) ? bytes : null;
  } catch {
    return null;
  }
}

export const removeModule = async (): Promise<void> => { await db('readwrite', (s) => s.delete('commas')); };
