// SPDX-License-Identifier: AGPL-3.0-or-later
// Открытие больших xlsx с окном «Открытие файла…»: проценты, время, кнопка «Отмена» (ADR-027).
// Разбор xlsx из 1С на 400 мегабайт XML длится секунды и минуты; в главном потоке окно при этом замирает и кажется зависшим.
// Поэтому файлы крупнее порога разбираются в рабочем потоке (open-worker.ts): окно живо, видны проценты, отмена обрывает поток сразу.
// Если потока нет (версия одним файлом, старый браузер) или он не запустился — открываем на месте, как раньше.
import { fromBytes, openXlsx, type Model } from './engine';
import type { WorkerMessage } from './open-worker';

/** Файлы крупнее этого (байт) открываются с окном прогресса и в рабочем потоке; мелкие — сразу на месте. */
export const OPEN_WORKER_MIN_BYTES = 3 << 20;

export class OpenCancelled extends Error { constructor() { super('Открытие отменено.'); this.name = 'OpenCancelled'; } }

/** Понятное сообщение вместо «RuntimeError: unreachable» и подобного. */
export function openErrorText(err: unknown, name: string): string {
  const text = String((err as Error)?.message ?? err);
  if (/memory|unreachable|out of bounds|allocation|RangeError/i.test(text)) {
    return `Не хватило памяти, чтобы открыть «${name}». Закройте другие программы и окна ENS-Table и попробуйте снова; файл не изменён. Если файл очень большой, откройте его в другой программе и сохраните только нужные листы.`;
  }
  return `Не удалось открыть «${name}»:\n${text}`;
}

function overlay(name: string, size: number): { update: (text: string, fraction: number | null) => void; close: () => void; cancelled: Promise<void> } {
  const el = document.createElement('div');
  el.setAttribute('style', 'position:fixed;inset:0;z-index:100001;background:rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;font:14px "Segoe UI",sans-serif');
  const mb = (size / 1048576).toFixed(1).replace('.', ',');
  el.innerHTML = `<div style="background:var(--bg,#fff);color:var(--fg,#222);min-width:380px;max-width:560px;padding:20px 24px;border-radius:8px;box-shadow:0 6px 28px rgba(0,0,0,.4)" role="dialog" aria-live="polite">
    <div style="font-weight:600;margin-bottom:6px">Открытие файла</div>
    <div data-f="name" style="opacity:.8;margin-bottom:10px;word-break:break-all"></div>
    <div data-f="text" style="margin-bottom:8px">Чтение…</div>
    <div style="height:8px;background:rgba(128,128,128,.3);border-radius:4px;overflow:hidden"><div data-f="bar" style="height:100%;width:0;background:#217346;transition:width .2s"></div></div>
    <div style="display:flex;justify-content:space-between;align-items:center;margin-top:12px"><span data-f="time" style="opacity:.7"></span><button data-f="cancel" style="padding:5px 16px">Отмена</button></div></div>`;
  el.querySelector<HTMLElement>('[data-f="name"]')!.textContent = `${name} (${mb} МБ)`;
  document.body.append(el);
  const t0 = performance.now();
  const timer = window.setInterval(() => { el.querySelector<HTMLElement>('[data-f="time"]')!.textContent = `${Math.round((performance.now() - t0) / 1000)} с`; }, 500);
  const cancelled = new Promise<void>((res) => el.querySelector('[data-f="cancel"]')!.addEventListener('click', () => res()));
  return {
    update: (text, fraction) => {
      el.querySelector<HTMLElement>('[data-f="text"]')!.textContent = text;
      el.querySelector<HTMLElement>('[data-f="bar"]')!.style.width = fraction === null ? '100%' : `${Math.round(fraction * 100)}%`;
      el.querySelector<HTMLElement>('[data-f="bar"]')!.style.opacity = fraction === null ? '.4' : '1';
    },
    close: () => { window.clearInterval(timer); el.remove(); },
    cancelled,
  };
}

/**
 * Открывает xlsx: мелкий — сразу, крупный — в рабочем потоке с окном прогресса и отменой.
 * Ошибки не глотает (вызывающий показывает `openErrorText`); отмена — `OpenCancelled`.
 */
export async function openXlsxLarge(bytes: Uint8Array, name: string, locale: string): Promise<Model> {
  const embedded = !!(globalThis as { __ENS_WASM_B64__?: string }).__ENS_WASM_B64__;
  if (bytes.length < OPEN_WORKER_MIN_BYTES || embedded || typeof Worker === 'undefined') return openXlsx(bytes, name, locale);
  let worker: Worker;
  try { worker = new Worker(new URL('./open-worker.ts', import.meta.url), { type: 'module' }); } catch { return openXlsx(bytes, name, locale); }
  const ui = overlay(name, bytes.length);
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
        else if (m.t === 'done') resolve(m.snapshot);
        else reject(new Error(m.message));
      };
      worker.postMessage({ bytes, name, locale });
    });
    ui.update('Открытие книги в окне…', null);
    await new Promise((r) => setTimeout(r, 30)); // дать нарисоваться подписи
    return fromBytes(snapshot);
  } finally {
    ui.close();
    worker.terminate();
  }
}
