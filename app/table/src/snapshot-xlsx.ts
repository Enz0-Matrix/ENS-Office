// SPDX-License-Identifier: AGPL-3.0-or-later
// Запасная копия книги в xlsx без остановки интерфейса: сборка идёт в рабочем потоке (snapshot-worker.ts).
// Если рабочий поток недоступен (версия одним файлом, старый браузер, ошибка), вызывающий соберёт xlsx сам — как раньше.

let seq = 0;

/** xlsx по снимку книги (`toBytes`) или `null`, если рабочий поток недоступен или не справился. */
export function xlsxInWorker(bytes: Uint8Array, timeoutMs = 120_000): Promise<Uint8Array | null> {
  // Версия одним файлом: движок вложен в страницу, рабочему потоку взять его неоткуда.
  if (typeof Worker === 'undefined' || (globalThis as { __ENS_WASM_B64__?: string }).__ENS_WASM_B64__) return Promise.resolve(null);
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./snapshot-worker.ts', import.meta.url), { type: 'module' });
    } catch {
      resolve(null);
      return;
    }
    const id = ++seq;
    // Поток живёт один снимок: память движка внутри него после работы не возвращается системе, пусть уходит целиком.
    const finish = (value: Uint8Array | null): void => { clearTimeout(timer); worker.terminate(); resolve(value); };
    const timer = setTimeout(() => finish(null), timeoutMs);
    worker.onmessage = (e: MessageEvent<{ id: number; xlsx?: Uint8Array; error?: string }>) => {
      if (e.data.id !== id) return;
      finish(e.data.xlsx ?? null);
    };
    worker.onerror = () => finish(null);
    worker.postMessage({ id, bytes });
  });
}
