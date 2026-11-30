// SPDX-License-Identifier: AGPL-3.0-or-later
// Рабочий поток: запасная копия книги в xlsx для папки восстановления (desktop.ts, snapshot).
// Собрать xlsx из большой книги — сотни миллисекунд и больше на слабом компьютере; в главном потоке это
// «замораживало» окно. Здесь свой экземпляр движка: получает снимок книги (внутренний формат), отдаёт xlsx.
import { fromBytes, loadEngine } from './engine';

let ready: Promise<void> | null = null;

self.onmessage = async (e: MessageEvent<{ id: number; bytes: Uint8Array }>) => {
  const { id, bytes } = e.data;
  try {
    ready ??= loadEngine();
    await ready;
    const model = fromBytes(bytes);
    const xlsx = model.toXlsx();
    (model as unknown as { free?: () => void }).free?.();
    (self as unknown as Worker).postMessage({ id, xlsx }, [xlsx.buffer as ArrayBuffer]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, error: String(err) });
  }
};
