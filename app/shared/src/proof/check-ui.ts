// SPDX-License-Identifier: AGPL-3.0-or-later
// Команда «Проверить запятые и ошибки»: окно с итогом и подключением модуля. Общая для редакторов.

import type { CommaReply, CommaRequest } from './commas.worker';
import { installModule, removeModule, storedModule } from './module';
import { allLines, proofSupported, setHints } from './proof';
import { ruleFindings, type Finding } from './rules';

function commas(module: ArrayBuffer, lines: string[]): Promise<Finding[][]> {
  // Поток живёт только на время проверки: модель не занимает память, пока ей не пользуются.
  const worker = new Worker(new URL('./commas.worker.ts', import.meta.url), { type: 'module' });
  return new Promise<Finding[][]>((resolve, reject) => {
    worker.onmessage = (e: MessageEvent<CommaReply>) => (e.data.error ? reject(new Error(e.data.error)) : resolve(e.data.found!));
    worker.onerror = (e) => reject(new Error(e.message));
    worker.postMessage({ module, lines } satisfies CommaRequest);
  }).finally(() => worker.terminate());
}

export interface CheckResult {
  found: number;
  /** Сколько абзацев проверено. */
  lines: number;
  /** Подключён ли модуль «Запятые». */
  module: boolean;
  failed?: string;
}

/** Проверить весь открытый текст и подчеркнуть находки. Сам текст не меняется. */
export async function checkText(): Promise<CheckResult> {
  const lines = allLines();
  const found = lines.map(ruleFindings);
  const module = await storedModule();
  let failed: string | undefined;
  if (module) {
    try {
      (await commas(module, lines)).forEach((list, i) => found[i].push(...list));
    } catch (e) {
      failed = String((e as Error).message ?? e);
    }
  }
  setHints(new Map(lines.map((l, i) => [l, found[i]])));
  return { found: found.reduce((n, f) => n + f.length, 0), lines: lines.length, module: !!module, failed };
}

/**
 * Окно команды: проверяет, показывает итог, предлагает подключить модуль.
 * `scope` — что именно проверяется, если не весь документ.
 */
export async function openCheck(scope = ''): Promise<void> {
  if (document.querySelector('.ens-check')) return;
  const box = document.createElement('div');
  box.className = 'ens-check';
  box.innerHTML = '<div role="dialog" aria-label="Проверка текста"><h2>Проверка текста</h2><p data-f="text" aria-live="polite"></p><p data-f="scope"></p><p data-f="note"></p><div class="ens-check-actions"></div></div>';
  const text = box.querySelector('[data-f="text"]')!;
  const note = box.querySelector('[data-f="note"]')!;
  const actions = box.querySelector('.ens-check-actions')!;
  box.querySelector('[data-f="scope"]')!.textContent = scope;
  const close = () => box.remove();
  const button = (label: string, act: () => void, primary = false) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: label, className: primary ? 'primary' : '' });
    b.onclick = act;
    actions.append(b);
    return b;
  };
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
  document.body.append(box);

  const pick = () => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.ensmod' });
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        await installModule(file);
        await run();
      } catch (e) {
        note.textContent = String((e as Error).message ?? e);
      }
    };
    input.click();
  };

  const run = async () => {
    actions.replaceChildren();
    note.textContent = '';
    if (!proofSupported()) { text.textContent = 'Проверка недоступна в этом браузере.'; button('Закрыть', close, true).focus(); return; }
    text.textContent = 'Проверяю…';
    const r = await checkText();
    if (!box.isConnected) return;
    text.textContent = !r.lines
      ? 'Проверять нечего: текста нет.'
      : r.found
      ? `Найдено мест: ${r.found}. Они подчёркнуты синим: щёлкните правой кнопкой, чтобы исправить или пропустить. Программа сама ничего не меняет.`
      : 'Замечаний нет. Это не значит, что ошибок нет: проверяются не все правила.';
    if (r.failed) note.textContent = `Запятые проверить не удалось: ${r.failed}`;
    else if (!r.module) {
      note.textContent = 'Пропущенные запятые ищет отдельный модуль «Запятые» (файл .ensmod). Он не подключён: проверены только простые правила.';
      button('Подключить модуль…', pick);
    } else button('Отключить модуль', () => { void removeModule().then(run); });
    button('Закрыть', close, true).focus();
  };
  await run();
}
