// SPDX-License-Identifier: AGPL-3.0-or-later
// Открытие больших xlsx с окном «Открытие файла…»: проценты, время, кнопка «Отмена» (ADR-027).
// Разбор xlsx из 1С на 400 мегабайт XML длится секунды и минуты; в главном потоке окно при этом замирает и кажется зависшим.
// Поэтому файлы крупнее порога разбираются в рабочем потоке (open-worker.ts): окно живо, видны проценты, отмена обрывает поток сразу.
// Если потока нет (версия одним файлом, старый браузер) или он не запустился — открываем на месте, как раньше.
import { fromBytes, openXlsx, wasmMemoryMB, type Model } from './engine';
import type { WorkerMessage } from './open-worker';
import { busyOverlay } from '../../shared/src/splash';
import { tableLogo } from './logo';

/** Файлы крупнее этого (байт) открываются с окном прогресса и в рабочем потоке; мелкие — сразу на месте. */
export const OPEN_WORKER_MIN_BYTES = 3 << 20;

/** Этапы разбора последнего открытия в рабочем потоке (мс); в отчёт о скорости попадают вместе с lastOpen. */
export let lastOpenStages: Record<string, number> | null = null;
/** Кривая чтения листа: [мс, %, мс, %, …]. */
export let lastOpenCurve: number[] | null = null;

export class OpenCancelled extends Error { constructor() { super('Открытие отменено.'); this.name = 'OpenCancelled'; } }

/** Понятное сообщение вместо «RuntimeError: unreachable» и подобного. */
export function openErrorText(err: unknown, name: string): string {
  const text = String((err as Error)?.message ?? err);
  if (/memory|unreachable|out of bounds|allocation|RangeError/i.test(text)) {
    return `Не хватило памяти, чтобы открыть «${name}». Закройте другие программы и окна ENS-Table и попробуйте снова; файл не изменён. Если файл очень большой, откройте его в другой программе и сохраните только нужные листы.`;
  }
  return `Не удалось открыть «${name}»:\n${text}`;
}

/**
 * Открывает xlsx: мелкий — сразу, крупный — в рабочем потоке с окном прогресса и отменой.
 * Ошибки не глотает (вызывающий показывает `openErrorText`); отмена — `OpenCancelled`.
 */
export async function openXlsxLarge(bytes: Uint8Array, name: string, locale: string): Promise<Model> {
  lastOpenStages = null;
  lastOpenCurve = null;
  const embedded = !!(globalThis as { __ENS_WASM_B64__?: string }).__ENS_WASM_B64__;
  let noWorker = false;
  try { noWorker = localStorage.getItem('ens-table.openInWorker') === '0'; } catch { /* нет хранилища */ }
  if (bytes.length < OPEN_WORKER_MIN_BYTES || embedded || noWorker || typeof Worker === 'undefined') return openXlsx(bytes, name, locale);
  let worker: Worker;
  try { worker = new Worker(new URL('./open-worker.ts', import.meta.url), { type: 'module' }); } catch { return openXlsx(bytes, name, locale); }
  const mb = (bytes.length / 1048576).toFixed(1).replace('.', ',');
  const ui = busyOverlay(tableLogo, { title: 'Открытие файла', name: `${name} (${mb} МБ)` });
  ui.update('Запуск…', null);
  try {
    const snapshot = await new Promise<Uint8Array>((resolve, reject) => {
      ui.cancelled.then(() => reject(new OpenCancelled()));
      worker.onerror = (e) => reject(new Error(e.message || 'сбой рабочего потока'));
      worker.onmessageerror = () => reject(new Error('сбой передачи данных'));
      worker.onmessage = (e: MessageEvent<WorkerMessage>) => {
        const m = e.data;
        if (m.t === 'progress') {
          const total = m.count || 1;
          ui.update(total > 1 ? `Чтение листа ${m.sheet + 1} из ${total}… ${Math.round(m.fraction * 100)} %` : `Чтение листа… ${Math.round(m.fraction * 100)} %`, (m.sheet + m.fraction) / total);
        } else if (m.t === 'phase') ui.update(m.text, null);
        else if (m.t === 'done') { lastOpenStages = m.stages; lastOpenCurve = m.curve; resolve(m.snapshot); }
        else reject(new Error(m.message));
      };
      worker.postMessage({ bytes, name, locale });
    });
    ui.update('Открытие книги в окне…', null);
    await new Promise((r) => setTimeout(r, 30)); // дать нарисоваться подписи
    const before = wasmMemoryMB();
    const model = fromBytes(snapshot);
    const stages = lastOpenStages as Record<string, number> | null;
    if (stages) { stages['mainWasmBeforeMB'] = before; stages['mainWasmAfterMB'] = wasmMemoryMB(); }
    return model;
  } finally {
    ui.close();
    worker.terminate();
  }
}
