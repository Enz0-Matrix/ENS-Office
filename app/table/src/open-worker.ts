// SPDX-License-Identifier: AGPL-3.0-or-later
// Рабочий поток: открытие большого xlsx (open-xlsx.ts). Разбор файла идёт здесь, окно остаётся живым, видны проценты, открытие можно отменить.
// Книга отдаётся окну в виде внутреннего снимка (`toBytes`): окно собирает из него модель быстро (секунда на миллионы ячеек).
import { loadEngine, openXlsxProgress, takeOpenStages, wasmMemoryMB } from './engine';

export type WorkerMessage =
  | { t: 'progress'; sheet: number; count: number; fraction: number }
  | { t: 'phase'; text: string }
  | { t: 'done'; snapshot: Uint8Array; stages: Record<string, number>; curve: number[] }
  | { t: 'error'; message: string };

let ready: Promise<void> | null = null;
const post = (m: WorkerMessage, transfer: Transferable[] = []): void => (self as unknown as Worker).postMessage(m, transfer);

self.onmessage = async (e: MessageEvent<{ bytes: Uint8Array; name: string; locale: string }>) => {
  const { bytes, name, locale } = e.data;
  try {
    const t0 = performance.now();
    ready ??= loadEngine();
    await ready;
    const t1 = performance.now();
    // Кривая чтения: пары «мс от начала, доля листа в процентах» (не чаще раза в секунду): видно, равномерно ли идёт разбор или тормозит на каком-то месте.
    const curve: number[] = [];
    let lastPoint = -1000;
    const model = openXlsxProgress(bytes, name, locale, (sheet, count, fraction) => {
      const now = performance.now() - t1;
      if (now - lastPoint >= 1000 && curve.length < 240) { lastPoint = now; curve.push(Math.round(now), Math.round(fraction * 100)); }
      post({ t: 'progress', sheet, count, fraction });
    });
    const t2 = performance.now();
    const stages = takeOpenStages();
    post({ t: 'phase', text: 'Подготовка книги…' });
    const snapshot = model.toBytes();
    const t3 = performance.now();
    (model as unknown as { free?: () => void }).free?.();
    stages['engine-load'] = Math.round(t1 - t0);
    stages['fromXlsx-total'] = Math.round(t2 - t1);
    stages['toBytes'] = Math.round(t3 - t2);
    stages['wasmMemoryMB'] = wasmMemoryMB();
    stages['snapshotMB'] = Math.round(snapshot.length / 1048576);
    post({ t: 'done', snapshot, stages, curve }, [snapshot.buffer as ArrayBuffer]);
  } catch (err) {
    post({ t: 'error', message: String(err) });
  }
};
