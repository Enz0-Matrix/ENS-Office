// SPDX-License-Identifier: AGPL-3.0-or-later
// Рабочий поток: открытие большого xlsx (open-xlsx.ts). Разбор файла идёт здесь, окно остаётся живым, видны проценты, открытие можно отменить.
// Книга отдаётся окну в виде внутреннего снимка (`toBytes`): окно собирает из него модель быстро (секунда на миллионы ячеек).
import { loadEngine, openXlsxProgress } from './engine';

export type WorkerMessage =
  | { t: 'progress'; sheet: number; count: number; fraction: number }
  | { t: 'phase'; text: string }
  | { t: 'done'; snapshot: Uint8Array }
  | { t: 'error'; message: string };

let ready: Promise<void> | null = null;
const post = (m: WorkerMessage, transfer: Transferable[] = []): void => (self as unknown as Worker).postMessage(m, transfer);

self.onmessage = async (e: MessageEvent<{ bytes: Uint8Array; name: string; locale: string }>) => {
  const { bytes, name, locale } = e.data;
  try {
    ready ??= loadEngine();
    await ready;
    const model = openXlsxProgress(bytes, name, locale, (sheet, count, fraction) => post({ t: 'progress', sheet, count, fraction }));
    post({ t: 'phase', text: 'Подготовка книги…' });
    const snapshot = model.toBytes();
    (model as unknown as { free?: () => void }).free?.();
    post({ t: 'done', snapshot }, [snapshot.buffer as ArrayBuffer]);
  } catch (err) {
    post({ t: 'error', message: String(err) });
  }
};
