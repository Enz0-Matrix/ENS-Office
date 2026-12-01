// SPDX-License-Identifier: AGPL-3.0-or-later
// Открытие больших xlsx с окном «Открытие файла…»: проценты, время, кнопка «Отмена» (ADR-027).
// Разбор xlsx из 1С на 400 мегабайт XML длится секунды и минуты; в главном потоке окно при этом замирает и кажется зависшим.
// Поэтому файлы крупнее порога разбираются в рабочем потоке (open-worker.ts): окно живо, видны проценты, отмена обрывает поток сразу.
// Если потока нет (версия одним файлом, старый браузер) или он не запустился — открываем на месте, как раньше.
import { fromBytes, openXlsx, wasmMemoryMB, type Model } from './engine';
import type { WorkerMessage } from './open-worker';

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

/** Логотип ENS-Table: буква «E» из ячеек таблицы и жёлтая рамка активной ячейки; ячейки «зажигаются» по очереди, рамка идёт по ним (только CSS). */
const LOGO_CELLS: [number, number][] = [[0, 0], [1, 0], [2, 0], [0, 1], [0, 2], [1, 2], [2, 2], [0, 3], [0, 4], [1, 4], [2, 4]];
const LOGO_CSS = `
.ens-open-logo{display:block;margin:0 auto 10px;width:64px;height:78px}
.ens-open-logo .c{fill:#e8f0fb;opacity:.28;animation:ens-open-cell 2.2s ease-in-out infinite}
.ens-open-logo .f{fill:none;stroke:#ffb400;stroke-width:2.2;animation:ens-open-frame 2.2s steps(1,end) infinite}
@keyframes ens-open-cell{0%,100%{opacity:.28}18%{opacity:1}40%{opacity:.28}}
@keyframes ens-open-frame{${LOGO_CELLS.map(([x, y], i) => `${Math.round((i * 100) / LOGO_CELLS.length)}%{transform:translate(${x * 20}px,${y * 16}px)}`).join('')}}
@keyframes ens-open-soft{0%,100%{opacity:.55}50%{opacity:1}}
@media (prefers-reduced-motion: reduce){.ens-open-logo .c{animation:ens-open-soft 3.2s ease-in-out infinite}.ens-open-logo .f{animation:none;display:none}}`;

function logoSvg(): string {
  const cells = LOGO_CELLS.map(([x, y], i) => `<rect class="c" x="${2 + x * 20}" y="${4 + y * 16}" width="17" height="13" rx="2.5" style="animation-delay:${(i * 0.2).toFixed(2)}s"/>`).join('');
  return `<svg class="ens-open-logo" viewBox="0 0 64 80" aria-hidden="true"><rect width="64" height="80" rx="9" fill="#17375e"/>${cells}<rect class="f" x="1" y="3" width="19" height="15" rx="3"/></svg>`;
}

function overlay(name: string, size: number): { update: (text: string, fraction: number | null) => void; close: () => void; cancelled: Promise<void> } {
  const el = document.createElement('div');
  el.setAttribute('style', 'position:fixed;inset:0;z-index:100001;background:rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;font:14px "Segoe UI",sans-serif');
  const mb = (size / 1048576).toFixed(1).replace('.', ',');
  el.innerHTML = `<div style="background:var(--bg,#fff);color:var(--fg,#222);min-width:380px;max-width:560px;padding:20px 24px;border-radius:8px;box-shadow:0 6px 28px rgba(0,0,0,.4)" role="dialog" aria-live="polite">
    <style>${LOGO_CSS}</style>${logoSvg()}
    <div style="font-weight:600;margin-bottom:6px;text-align:center">Открытие файла</div>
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
  lastOpenStages = null;
  lastOpenCurve = null;
  const embedded = !!(globalThis as { __ENS_WASM_B64__?: string }).__ENS_WASM_B64__;
  let noWorker = false;
  try { noWorker = localStorage.getItem('ens-table.openInWorker') === '0'; } catch { /* нет хранилища */ }
  if (bytes.length < OPEN_WORKER_MIN_BYTES || embedded || noWorker || typeof Worker === 'undefined') return openXlsx(bytes, name, locale);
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
